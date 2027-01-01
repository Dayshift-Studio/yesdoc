import { amountWithCurrency, invoiceBalance } from "./amount.ts";
import { currentRetainer, paymentAfterDeadline, paymentLabel, retainerOverview } from "./retainer.ts";
import { schedulePanel } from "./schedule-view.ts";
// The page bodies. Nothing here decides anything: each function draws what
// the handlers in app.ts hand it.

import { unitWord } from "@yesdoc/schema";
import { rateSays, dayIn, termReviews, termSaid, zoneSays, billingLimits, stepRefundLimits, pendingSignerAsk, declinedAsk, toChase, byWords, maskEmail, methodSays, money, paidSays, settledStatus, placeKey, readyToSign, sameSignerName, stillToSign, type RecordActor, nextSays, standingSays, stepSays, whenSays, ladderSays, refundSays, termSays, type Answers, type SettledRung, type SettledStep, type SettledTerm, type Change, type Doc, type DocNode, type DocState, type FrozenDoc, type LogCheck, type LogLine, type Mark, type Obligation, type Obligations, type Problem, type ShownDoc } from "@yesdoc/core";

import { SAMPLE_PDF_SHA256, SAMPLE_PDF_URL } from "./sample-proof.ts";
import { sealFingerprints, type SealCertificates } from "./legal.ts";
import { dollars, draftFields, type Fields } from "./draft-form.ts";
import type { Proposal } from "./proposals.ts";
import { html, paragraphs, when, type Html, inList } from "./html.ts";
import { signingOrder } from "./signing-order.ts";
import type { AgentMark } from "./desk.ts";
import { dayOf } from "./completed-email.ts";
import { noPayDate, owedNow, PAY_WHEN } from "./pay-reminders.ts";
import type { Reminders } from "./reminders.ts";
import { clausesOf, type Clause } from "./clauses.ts";
import { chatGPTLink } from "./chatgpt.ts";
import { agentMark } from "./marks.ts";

const notice = (kind: "error" | "ok" | "info", text: string | undefined | null) =>
  text ? html`<p class="notice ${kind}" role="${kind === "error" ? "alert" : "status"}">${text}</p>` : html``;

const STATUS: Record<DocState["status"], string> = {
  open: "Sent, not signed yet",
  frozen: "At the sign step",
  signed: "Signed",
  withdrawn: "Withdrawn",
};

const badge = (status: DocState["status"]) => html`<span class="badge ${status}">${STATUS[status]}</span>`;

/** The strip of nodes: where the document has been. Each signed node links
 * to its sealed PDF, the document as it stood then. */
export function strip(nodes: DocNode[], docId: string, invoices: DocState["invoices"] = []): Html {
  const number = (i: number) => invoices.find(invoice => invoice.i === i)?.number ?? i;
  const label = (node: DocNode) => {
    switch (node.kind) {
      case "sent":
        return "Sent";
      case "revised":
        return `Revision ${node.rev}`;
      case "signed":
        return `Signed, version ${node.n}`;
      case "proposed":
        return `Change order ${node.k} proposed`;
      case "withdrawn":
        return `Change order ${node.k} withdrawn`;
      case "recalled":
        return "Withdrawn";
      case "undone":
        return `Agent's signature on version ${node.n} undone`;
      case "change":
        return `Change order ${node.k} signed, version ${node.n}`;
      case "invoice":
        return `Invoice ${number(node.i)} sent`;
      case "voided":
        return `Invoice ${number(node.i)} voided`;
      case "paid":
        return `Payment on invoice ${number(node.i)}`;
      case "step-paid":
        return node.method === "trust" ? "Deposit held in trust" : `Paid${methodSays(node.method) ? ` by ${methodSays(node.method)}` : ""}${node.source === "recorded" ? ", recorded by the business" : ""}`;
      case "step-refunded":
        return `Refunded`;
    }
  };
  return html`<ol class="strip">
    ${nodes.map(
      (node) => html`<li class="${node.kind}">
        <strong>${label(node)}</strong>
        ${when(node.at)}
        ${"note" in node && node.note ? html`<span class="note">${node.note}</span>` : ""}
        ${node.kind === "signed" || node.kind === "change" ? html`<a class="as-it-stood" href="/d/${docId}/signed/${node.n}.pdf">Sealed PDF of version ${node.n}</a>` : ""}
        ${node.kind === "invoice" ? html`<a class="as-it-stood" href="/d/${docId}/invoice/${node.i}.pdf">Sealed invoice</a>` : ""}
        ${node.kind === "paid" || (node.kind === "step-paid" && node.sealed) ? html`<a class="as-it-stood" href="/d/${docId}/receipt/${node.p}.pdf">Sealed receipt</a>` : ""}
      </li>`,
    )}
  </ol>`;
}

/** What the signed schedule still asks, as either side reads it: what is
 * next, then every step with where it stands. The business also gets the
 * steps it can take: invoice a payment, or say a step is done. */
const PAY_METHODS: [string, string][] = [
  ["e-transfer", "e-Transfer"],
  ["cheque", "Cheque"],
  ["cash", "Cash"],
  ["wire", "Wire"],
  ["card", "Card (taken elsewhere)"],
  ["trust", "Held in trust"],
  ["other", "Other"],
];

export type CheckoutView = { state: "ready" | "pending" | "review"; step: string; label: string; amount: number; token: string; reserved?: boolean; hold?: string };

function checkoutPanel(id: string, offer: CheckoutView, currency: string, business: boolean) {
  const { state, label, amount, token } = offer;
  const mode = html`<strong>Stripe test mode</strong> · No real money moves.`;
  if (state === "ready") {
    if (business) return html`<p class="hint">${mode} ${offer.reserved ? "Checkout is open. Wait for Stripe before recording another payment." : "Your client can try checkout for " + label + ". Stripe payments appear here automatically."}</p>`;
    const name = /^(deposit|balance)$/i.test(label) ? label.toLowerCase() : label;
    return html`<form method="post" action="/d/${id}/checkout" class="stripe-checkout">
      <p class="hint" id="checkout-mode">${mode}</p>
      <input type="hidden" name="token" value="${token}">
      <button aria-describedby="checkout-mode">${offer.reserved ? "Resume checkout" : "Pay " + name} · <span>${money(amount, currency)} ${currency}</span></button>
      <p class="hint">${offer.reserved ? "Already paid? Wait for your receipt before trying again." : "You can still arrange an e-Transfer or another payment method with the business."}</p>
    </form>`;
  }
  const review = state === "review";
  return html`<div class="stripe-checkout" role="status">
    <p class="hint">${mode}</p>
    <strong>${label} · ${review ? "Payment needs review" : "Confirmation pending"}</strong>
    <p>${business
      ? review ? "Compare the payment in Stripe with the signed schedule before taking any action." : "Wait for Stripe to confirm. Don’t record this payment manually."
      : review ? "Contact the business before trying another payment." : "Wait for confirmation before paying again. Refresh this page to check."}</p>
  </div>`;
}

function termControls(id: string, version: number, term: NonNullable<Obligations["term"]>, side: "sender" | "signer"): Html {
  const describe = (event: (typeof term.history)[number]) =>
    termSaid(event, event.side === "signer" ? "The signer" : side === "sender" ? "You" : "The sender")
      .replace(/\b\d{4}-\d\d-\d\d\b/g, longDate);
  return html`${term.pending ? html`<p>${describe(term.pending)}${term.pending.side === side ? " Awaiting approval." : ""}</p>` : ""}
      <div class="actions">${termReviews(id, version, term, side).map(option =>
        html`<a class="button quiet" href="${option.path}">${option.label}</a>`)}</div>
      ${term.history.length ? html`<details><summary>Term history</summary>${term.history.map(event => html`<p>${longDate(dayIn(event.at, term.timeZone ?? "UTC"))} · ${describe(event)}</p>`)}</details>` : ""}`;
}

function retainerSummary(id: string, version: number, plan: NonNullable<ReturnType<typeof currentRetainer>>, currency: string, side: "sender" | "signer", signedTotal?: number) {
  const { next, paid, total, term } = plan;
  const cash = (cents: number) => money(cents, currency);
  const recorded = term.history.findLast(event => event.action === "notice");
  return html`<section class="retainer-summary"${side === "signer" ? html` id="due"` : ""} aria-label="Current agreement">
    <div class="paid-total">
      <span>${paid === total ? "Paid in full" : "Paid to date"}</span>
      <strong>${cash(paid)}</strong> <span class="paid-of">of ${cash(total)} ${currency}</span>
      <progress value="${paid}" max="${total}" aria-label="Payment progress"></progress>
    </div>
    <dl>
      ${next ? html`<div class="${next.status}"><dt>${next.status === "overdue" ? "Overdue" : next.status === "today" ? "Due today" : "Next payment"}</dt>
        <dd>${cash(next.leftCents!)} · ${longDate(next.date!)}</dd></div>` : ""}
      ${term.noticeBy ? html`<div><dt>${term.noticeBy < term.today ? "Notice deadline passed" : "Give notice by"}${term.timeZone ? html`<small>${zoneSays(term.timeZone)}</small>` : ""}</dt><dd>${longDate(term.noticeBy)}${term.noticeEnds && term.noticeEnds !== term.ends && term.noticeBy >= term.today ? html`<small>to end ${longDate(term.noticeEnds)}</small>` : ""}</dd></div>` : ""}
      ${recorded && term.status !== "Renews" ? html`<div><dt>Notice given</dt><dd>${localWhen(recorded.at)}</dd></div>` : ""}
      <div><dt>${term.status === "Renews" ? "Auto-renews after" : term.status}</dt><dd>${longDate(term.ends)}</dd></div>
      ${signedTotal !== undefined && signedTotal !== total ? html`<div><dt>Signed total</dt><dd>${amountWithCurrency(signedTotal, currency)}</dd></div>` : ""}
    </dl>
    ${termControls(id, version, term, side)}
  </section>`;
}

type ScheduleOptions = { business?: boolean; summarized?: boolean; canInvoiceCents?: number; signedTotal?: number; from?: string; checkout?: CheckoutView };

export function obligationsList(state: DocState, due: Obligations | undefined, currency: string, options: ScheduleOptions = {}): Html {
  if (!due?.steps.length) return html``;
  const id = state.docId;
  const next = due.next;
  const plan = options.business && !options.checkout && options.signedTotal !== undefined
    ? currentRetainer(due, options.signedTotal) : undefined;
  if (plan && state.signed) {
    return html`<section class="card due" id="due">
      ${retainerSummary(id, state.signed.n, plan, currency, "sender", options.signedTotal)}
      ${retainerOverview(due, currency)}
      ${scheduleDetails(state, due, currency, { ...options, summarized: true })}
    </section>`;
  }
  return html`<section class="${options.business ? "card " : ""}due" id="due">
    ${options.summarized ? "" : html`<h2>${next || due.owedBackCents ? "What happens next" : "Everything in the schedule is done"}</h2>
      ${due.owedBackCents ? html`<p class="due-next">${money(due.owedBackCents, currency)} is owed back to the client.</p>` : ""}
      ${next ? html`<p class="due-next ${next.status}"><strong>Next:</strong> ${datesOut(nextSays(next, currency))}</p>` : ""}`}
    ${options.checkout ? checkoutPanel(id, options.checkout, currency, !!options.business) : ""}
    ${options.business && options.checkout?.hold ? html`<form action="/business/d/${id}/checkout/close" method="post" class="due-act">
      <input type="hidden" name="hold" value="${options.checkout.hold}">
      <p class="hint">Switching to e-Transfer? Close the unpaid card checkout first, then record the transfer when it arrives.</p>
      <button class="quiet">Close unpaid checkout</button>
    </form>` : ""}
    ${due.term && state.signed ? html`<div class="term-current">
      <h3>Current term</h3>
      <p><strong>${due.term.status} ${longDate(due.term.ends)}</strong>${due.term.noticeBy ? ` · Notice by ${longDate(due.term.noticeBy)}${due.term.noticeEnds !== due.term.ends ? ` to end it ${longDate(due.term.noticeEnds!)}` : ""}` : ""}${due.term.timeZone ? ` (${zoneSays(due.term.timeZone)})` : ""}</p>
      ${due.agreedCents !== undefined && options.signedTotal !== undefined && due.agreedCents !== options.signedTotal ? html`<p>${money(due.agreedCents, currency)} agreed to date. ${money(options.signedTotal, currency)} was signed.</p>` : ""}
      ${termControls(id, state.signed.n, due.term, options.business ? "sender" : "signer")}
    </div>` : ""}
    ${retainerOverview(due, currency)}
    ${scheduleDetails(state, due, currency, options)}
  </section>`;
}

function scheduleDetails(state: DocState, due: Obligations, currency: string, options: ScheduleOptions): Html {
  const id = state.docId;
  const next = due.next;
  // Keep the next payment above a long run of settled months. Leave
  // refunds, held money and anything owed back in the full schedule.
  const paid = new Set(options.business && !due.owedBackCents ? due.steps.filter(step =>
    step.repeats && step.status === "paid" && step.cents && step.paidCents === step.cents &&
    step.payments?.every(p => p.kind === "payment" && p.source === "recorded" && p.method !== "trust") &&
    step.id !== options.checkout?.step) : []);
  if (paid.size < 3) paid.clear();
  const list = (steps: Obligation[]) => !steps.length ? "" : html`<ol class="due-steps">
      ${steps.map((step, index) => {
        const settled = settledStatus(step.status);
        const { receivedCents, heldCents, unallocatedCents, processorCents } = stepRefundLimits(step.payments ?? []);
        const blocked = options.checkout?.step === step.id && (options.checkout.state !== "ready" || options.checkout.reserved);
        const available = Math.min(step.leftCents ?? 0, options.canInvoiceCents ?? Infinity);
        return html`<li class="due-step ${step.status}${step === next ? " due-now" : ""}">
          <span class="due-mark" aria-hidden="true">${settled ? "✓" : String(index + 1)}</span>
          <div class="due-what">
            <div class="due-label">
              <span class="due-text">${step.text}</span>
              ${step.cents !== undefined ? html`<span class="due-amount">${money(step.cents, currency)}</span>` : ""}
            </div>
            <span class="due-when">${step.date && !settled ? html`<time datetime="${step.date}">${longDate(step.date)}</time> · ` : ""}${datesOut(standingSays(step, currency, options.from))}</span>
            ${
              options.business && step.part !== due.term?.id && !settled && step.cents === undefined
                ? html`<form class="due-act" method="post" action="/business/d/${id}/step/${step.id}/done">
                    <input type="hidden" name="reviewedHead" value="${state.head.hash}">
                    <input name="note" maxlength="200" placeholder="A line for the client (optional)" aria-label="A line for the client (optional)">
                    <button class="quiet">Mark done</button>
                  </form>`
                : ""
            }
            ${
              options.business && step.part !== due.term?.id && step.status === "done"
                ? html`<form class="due-act" method="post" action="/business/d/${id}/step/${step.id}/reopen"><input type="hidden" name="reviewedHead" value="${state.head.hash}"><button class="link">Not done after all</button></form>`
                : ""
            }
            ${
              options.business && available > 0 && !blocked
                ? html`<details class="due-act pay-record">
                    <summary>Record a payment</summary>
                    <p class="hint">Only record money received or held in trust. Anyone with the link can see the reference. Omit bank and card details.</p>
                    <form method="post" action="/business/d/${id}/step/${step.id}/paid">
                      <label><span>Amount</span><input name="amount" inputmode="decimal" value="${dollars(available)}" required></label>
                      <label><span>How</span><select name="method">
                        ${PAY_METHODS.map(([value, label]) => html`<option value="${value}">${label}</option>`)}
                      </select></label>
                      <label><span>Paid on</span><input type="date" name="paidOn" aria-describedby="paid-on-${step.id}"></label><span class="hint" id="paid-on-${step.id}">Defaults to today in Edmonton.</span>
                      <label><span>Reference</span><input name="reference" maxlength="80" placeholder="Optional"></label>
                      <label><span>Held by (trust only)</span><input name="heldBy" maxlength="120"></label>
                      <input type="hidden" name="billingHead" value="${state.head.hash}">
                      <button class="quiet">Record payment</button>
                    </form>
                  </details>`
                : ""
            }
            ${options.business && processorCents > 0 ? html`<p class="hint">Issue refunds for the ${money(processorCents, currency)} paid through Stripe in your Stripe Dashboard. Don’t record them again here.</p>` : ""}
            ${options.business && unallocatedCents > 0 ? html`<p class="notice info" role="status">
              After an earlier refund, ${money(unallocatedCents, currency)} of the remaining credit has an unclear source.
              Reconcile the job ledger with the trust and business statements. Only confirmed amounts can be recorded as refunds.</p>` : ""}
            ${
              options.business && (receivedCents > 0 || heldCents > 0)
                ? html`<details class="due-act pay-record">
                    <summary>Record a refund</summary>
                    <p class="hint">Record money you already returned. This leaves the signed price unchanged. To lower the price or waive a balance, send a change order.</p>
                    ${processorCents ? html`<p class="hint">You can record refunds here for ${money(receivedCents, currency)} received outside Stripe${heldCents ? ` and ${money(heldCents, currency)} held in trust` : ""}.</p>`
                      : heldCents || unallocatedCents ? html`<p class="hint">Confirmed amounts are ${money(heldCents, currency)} in trust and ${money(receivedCents, currency)} with the business. Enter separate returns for each.</p>` : ""}
                    <form method="post" action="/business/d/${id}/step/${step.id}/refund">
                      <label><span>Returned on</span><input type="date" name="paidOn"></label>
                      <label><span>Amount</span><input name="amount" inputmode="decimal" required></label>
                      <label><span>How</span><select name="method">
                        ${PAY_METHODS.filter(([value]) => value === "trust" ? heldCents > 0 : receivedCents > 0).map(([value, label]) => html`<option value="${value}">${value === "trust" ? "Returned from trust" : label}</option>`)}
                      </select></label>
                      <label><span>Reason shown to the client</span><input name="note" maxlength="200" placeholder="Optional"></label>
                      <input type="hidden" name="billingHead" value="${state.head.hash}">
                      <button class="quiet">Record the refund</button>
                    </form>
                  </details>`
                : ""
            }
          </div>
        </li>`;
      })}
    </ol>`;
  if (!options.business) return html`<details class="due-details"><summary>View schedule details</summary>${list(due.steps)}</details>`;
  // The term summary above already gives the renewal and notice dates.
  const remaining = due.steps.filter(step => !paid.has(step) && (!options.summarized || step.part !== due.term?.id));
  return html`${list(remaining)}
    ${paid.size ? html`<details class="paid-months"><summary>${paid.size} paid months</summary>${list([...paid])}</details>` : ""}
    ${due.steps.some(step => step.cents !== undefined) ? html`<p class="hint">Each payment you record creates a sealed receipt for the client.</p>` : ""}`;
}

// The landing and sign-in pages.

/** Invoices and payments under a signed document, as either side reads
 * them. The business also gets the steps: record a payment, or void. */
export function billing(state: DocState, currency: string, options: { business?: boolean; signedTotal?: number; agreedTotal?: number } = {}): Html {
  const id = state.docId;
  const cash = (amount: number) => money(amount, currency);
  // What it comes to today, which a renewal or an early end can move from what was signed.
  const total = options.agreedTotal ?? options.signedTotal;
  const moved = total !== options.signedTotal;
  const { overcommittedCents, collectibleCents, netStepCents, owedBackCents, owingCents: owing } = invoiceBalance(state, total);
  let balanceNotice: Html | undefined;
  if (owedBackCents) {
    balanceNotice = html`<p class="notice info" role="status"><strong>${cash(owedBackCents)} is owed back to the client.</strong>
      Payments and credits exceed the current total.
      ${options.business ? "Check your records and arrange the return with the client." : "Contact the business to confirm the return."}
      YesDoc does not move money.</p>`;
  } else if (overcommittedCents) {
    balanceNotice = html`<p class="notice info" role="status">
      <strong>${owing ? `${cash(owing)} remains payable across the agreement.` : "No further payment is due."}</strong>
      The open invoices show ${cash(overcommittedCents)} more than is due.
      ${options.business ? "Check the invoices against the current terms." : ""}</p>`;
  }
  const row = (label: string, cents: number) =>
    html`<div><dt>${label}</dt><dd>${amountWithCurrency(cents, currency)}</dd></div>`;
  return html`<dl class="amounts bill-sum">
      ${total === undefined ? "" : row(moved ? "Agreed to date" : "Signed total", total)}
      ${row("Invoiced", state.invoicedCents)}
      ${row(netStepCents ? "Paid on invoices" : "Received", state.paidCents)}
      ${netStepCents ? row("Schedule credit", netStepCents) : ""}
      ${!balanceNotice && state.invoicedCents > 0 ? row("Invoice balance", owing) : ""}
    </dl>
    ${balanceNotice}
    <ol class="bill">
      ${state.invoices.map((invoice) => {
        const left = invoice.amountCents - invoice.paidCents;
        const canCollect = Math.min(left, collectibleCents ?? left);
        const status = invoice.voided ? "voided" : left === 0 ? "paid" : invoice.paidCents ? "part" : "owing";
        const badge = overcommittedCents && left && !invoice.voided
          ? canCollect ? "Review balance" : "No payment due"
          : { voided: "Voided", paid: "Paid", part: `${cash(left)} still owing`, owing: "Owing" }[status];
        return html`<li class="${status}">
          <p class="bill-head">
            <strong>Invoice ${invoice.number ?? invoice.i}</strong>
            <span class="bill-amount">${cash(invoice.amountCents)}</span>
            <span class="badge ${status}">${badge}</span>
          </p>
          <p class="hint">Sent ${when(invoice.at)}${invoice.due ? html` · due ${dayOf(invoice.due)}` : ""} · <a href="/d/${id}/invoice/${invoice.i}.pdf">Sealed invoice</a></p>
          ${invoice.note ? html`<p>${invoice.note}</p>` : ""}
          ${invoice.voided ? html`<p class="hint">Voided ${when(invoice.voided.at)}: ${invoice.voided.note}</p>` : ""}
          ${invoice.payments.map(
            (payment) => html`<p class="hint">${cash(payment.amountCents)} received ${when(payment.at)}${payment.note ? `: ${payment.note}` : ""} · <a href="/d/${id}/receipt/${payment.p}.pdf">Sealed receipt</a></p>`,
          )}
          ${
            options.business && !invoice.voided && left > 0
              ? html`<div class="bill-steps">
                  ${canCollect > 0 ? html`<form method="post" action="/business/d/${id}/invoice/${invoice.i}/paid">
                    <label class="field"><span>Amount received</span><input name="amount" inputmode="decimal" value="${dollars(canCollect)}" required></label>
                    <label class="field"><span>Note visible to link holders (optional)</span><input name="note" maxlength="500" placeholder="E-transfer, cheque 114"></label>
                    <input type="hidden" name="billingHead" value="${state.head.hash}">
                    <button>Record payment</button>
                  </form>` : ""}
                  ${
                    invoice.paidCents === 0
                      ? html`<form method="post" action="/business/d/${id}/invoice/${invoice.i}/void">
                          <label class="field"><span>Why void it</span><input name="note" maxlength="500" required></label>
                          <input type="hidden" name="billingHead" value="${state.head.hash}">
                          <button class="quiet">Void invoice ${invoice.number ?? invoice.i}</button>
                        </form>`
                      : ""
                  }
                </div>`
              : ""
          }
        </li>`;
      })}
    </ol>`;
}

/** One part in plain words, for the sender reading it over. */
function readOver(part: Doc["parts"][number], currency: string): Html {
  switch (part.kind) {
    case "heading":
      return html`<h2>${part.text}</h2>`;
    case "text":
      return paragraphs(part.text);
    case "notice":
      return html`<div class="notice">${paragraphs(part.text)}</div>`;
    case "lines":
      return html`${part.title ? html`<h2>${part.title}</h2>` : ""}
        <ul class="entry-lines">${part.items.map((item) => {
          const how = item.kind === "optional" ? `Optional · ${item.on ? "included" : "excluded"}`
            : item.kind === "choice" ? `Pick one · ${item.group}${item.on ? " · selected" : ""}` : "";
          const range = item.qtyRange ? `Choose ${item.qtyRange.min}–${item.qtyRange.max}` : "";
          const rate = money(item.unitCents, currency);
          const unit = unitWord(item.qty, item.unit);
          const qty = item.qty !== 1 || unit || range ? `${item.qty}${unit ? ` ${unit}` : ""} × ${rate}` : "";
          const detail = [qty, range, how].filter(Boolean).join(" · ");
          return html`<li><div>${item.text}${detail ? html`<small>${detail}</small>` : ""}
            ${item.features?.length ? html`<ul>${item.features.map(point => html`<li>${point}</li>`)}</ul>` : ""}
          </div><strong>${money(item.qty * item.unitCents, currency)}</strong></li>`;
        })}</ul>`;
    case "choice":
      return html`<p>${part.ask} <span class="hint">(the reader picks one)</span></p><ul>${part.options.map((option) => html`<li>${option.text}</li>`)}</ul>`;
    case "field":
      return html`<p>${part.ask} <span class="hint">(the reader fills in ${part.type === "text" ? "text" : `a ${part.type}`}${part.required === false ? ", if they like" : ""})</span></p>`;
    case "acknowledge":
      return html`<p>${part.text} <span class="hint">(the reader ticks this before signing)</span></p>`;
    case "schedule":
      return html`<h2>${part.title ?? "Schedule"}</h2><ul>${part.steps.map((step) => html`<li>${datesOut(stepSays(step, currency))}</li>`)}</ul>`;
    case "ladder":
      return html`<h2>${part.title ?? "Cancelling"}</h2><p>${ladderSays(part)}<span class="hint">${part.from ? " (counted back from the date the reader gives)" : ""}</span></p>`;
    case "term":
      return html`<h2>${part.title ?? "Term"}</h2><p>${termSays(part)}</p>`;
  }
}

/** A schedule as the reader sees it: each step, when it falls due, and what is to pay. */
function scheduleTable(title: string | undefined, steps: SettledStep[], currency: string, mark: (id: string) => Html = () => html``, standing?: { due: Obligations; from: string }): Html {
  const share = (bps: number) => `${(bps / 100).toFixed(2).replace(/\.?0+$/, "")}%`;
  // Once signed, each step says where it stands, on the line itself: paid, and who vouches for it, or when it is due.
  const now = (id: string) => standing?.due.steps.find((one) => one.id === id);
  // A monthly payment is one line here, and says how far along it is.
  const along = (id: string) => {
    const months = standing?.due.steps.filter((one) => one.repeats === id && one.status !== "stopped") ?? [];
    if (!months.length) return "";
    const next = months.find((one) => !settledStatus(one.status));
    return [`${months.filter((one) => one.status === "paid").length} of ${months.length} paid`, next ? `${next.text}: ${lineSays(next, currency, standing!.from).replace(/^./, (first) => first.toLowerCase())}` : ""].filter(Boolean).join(" · ");
  };
  return html`<h2 class="lines-title">${title ?? "Schedule"}</h2>
    <ol class="sched">
      ${steps.map((settledStep) => {
        const at = now(settledStep.id);
        const step = at?.cents !== undefined ? { ...settledStep, cents: at.cents } : settledStep;
        return html`<li class="sched-step${at ? ` ${at.status}` : ""}">
          <span class="step-what"><span class="text">${step.text}${mark(step.id)}</span>
            ${
              at
                ? html`<span class="step-standing ${at.status}">${lineSays(at, currency, standing!.from)}</span>`
                : step.due
                  ? html`<span class="step-due">${step.date && step.date !== step.due ? html`<strong>${longDate(step.date)}</strong> · ${step.due}` : html`<strong>${datesOut(step.due)}</strong>`}</span>${step.every && standing ? html`<span class="step-standing">${along(step.id)}</span>` : ""}`
                  : ""
            }</span>
          ${step.cents !== undefined ? html`<span class="amount">${money(step.cents, currency)}${at?.status === "paid" && step.cents > 0
            ? html` <small class="paid-stamp">${at.heldCents ? "Held in trust" : "Paid"}</small>`
            : step.percent !== undefined ? html` <small>${share(step.percent)}</small>` : ""}</span>` : ""}
        </li>`;
      })}
    </ol>
    ${standing?.due.owedBackCents ? html`<p class="sched-owed">${money(standing.due.owedBackCents, currency)} is owed back: more was paid than the agreement now comes to.</p>` : ""}`;
}

/** Where a step stands, as its line in the agreement says it: the day it is
 * due rather than a count of days, and how it was paid once it is. */
function lineSays(step: Obligation, currency: string, from: string): string {
  if (settledStatus(step.status) || !step.date) return datesOut(standingSays(step, currency, from));
  const refund = step.refundedCents ? `${money(step.refundedCents, currency)} refunded · ` : "";
  const left = step.cents !== undefined && step.leftCents && (step.leftCents < step.cents || refund) ? `${money(step.leftCents, currency)} left, ` : "";
  const when = step.status === "overdue" ? `was due ${longDate(step.date)}` : step.status === "today" ? "due today" : `due ${longDate(step.date)}`;
  return `${refund}${left}${when}`.replace(/^./, (first) => first.toUpperCase());
}

/** What confirming a term action does to the money, before the person confirms it. */
export function termEffect(before: Obligations | undefined, after: Obligations | undefined, action: { action: string; intent: string }, currency: string): Html {
  const pays = (due: Obligations | undefined) => due?.steps.filter((step) => step.cents !== undefined) ?? [];
  if (!before || !after || !pays(after).length || action.action === "withdraw" || action.action === "decline") return html``;
  const was = new Map(pays(before).map((step) => [step.id, step.status]));
  const list = (steps: Obligation[]) => {
    const total = amountWithCurrency(steps.reduce((sum, step) => sum + (step.cents ?? 0), 0), currency);
    const label = (step: Obligation) => step.date ? longDate(step.date) : step.text;
    const details = steps.length > 3
      ? [`${steps.length} payments · ${label(steps[0]!)} to ${label(steps.at(-1)!)}`]
      : steps.map(step => steps.length === 1 ? step.text : `${step.text} · ${money(step.cents!, currency)}`);
    return html`${total}${details.map(line => html`<span>${line}</span>`)}`;
  };
  // A month nobody has paid that no longer begins isn't listed after an end, so it is found from before.
  const now = new Map(pays(after).map((step) => [step.id, step.status]));
  const stops = pays(before).filter((step) => step.status !== "stopped" && (now.get(step.id) ?? "stopped") === "stopped");
  const adds = pays(after).filter((step) => !was.has(step.id));
  const left = pays(after).reduce((sum, step) => sum + (step.leftCents ?? 0), 0);
  // Asking takes effect only when the other side agrees, so it says what would follow from agreeing now.
  const asked = action.action === "renew" || action.action === "end";
  return html`<dl class="facts">
    ${stops.length ? html`<dt>No longer due</dt><dd>${list(stops)}</dd>` : ""}
    ${adds.length ? html`<dt>Adds</dt><dd>${list(adds)}</dd>` : ""}
    <dt>${asked ? "Left to pay if agreed today" : "Left to pay"}</dt><dd>${left ? amountWithCurrency(left, currency) : "Nothing"}</dd>
    ${after.owedBackCents ? html`<dt>Owed back to the client</dt><dd>${amountWithCurrency(after.owedBackCents, currency)}</dd>` : ""}
  </dl>${stops.length ? html`<p class="hint">To settle on a different amount, propose a change to the agreement first.</p>` : ""}
  ${action.intent === "renew" && !adds.length ? html`<p class="hint">The agreement lists its payments one by one, so renewing adds none. To add them, propose a change.</p>` : ""}`;
}

/** Use the same earliest open step and remaining amount as the schedule.
 * The signed total stays on the document, even after a partial payment. */
function signedNext(due: Obligations | undefined, frozen: FrozenDoc, state: DocState): Html {
  // The same reading as the reminders: money already on an invoice isn't asked for again by the schedule.
  const { owed } = owedNow(state, { frozen, due }, new Date().toISOString().slice(0, 10));
  const bills = owed.flatMap((one) => {
    const bill = state.invoices.find((invoice) => one.key === `invoice ${invoice.i}`);
    return bill ? [html`<div class="signed-next">
      <span>${one.text}<small>${one.date ? html`Due ${longDate(one.date)} · ` : ""}<a href="/d/${state.docId}/invoice/${bill.i}.pdf">View invoice</a></small></span>
      <strong>${amountWithCurrency(one.cents, frozen.currency)}</strong></div>`] : [];
  });
  if (!due) return html`${bills}`;
  const { currency, totalCents: signedTotal } = frozen;
  const amounts = html`${bills}
    ${due.term && due.agreedCents !== undefined && due.agreedCents !== signedTotal ? html`<div class="signed-next"><span>Current total</span>
      <strong>${amountWithCurrency(due.agreedCents, currency)}</strong></div>` : ""}
    ${due.owedBackCents ? html`<div class="signed-next"><span>Refund due</span>
      <strong>${amountWithCurrency(due.owedBackCents, currency)}</strong></div>` : ""}`;
  if (!due.next) {
    if (due.owedBackCents || !due.steps.length) return amounts;
    const prices = due.steps.filter(item => item.cents);
    const paid = prices.length && prices.every(item => item.status === "paid" && !item.heldCents);
    return bills.length ? amounts : html`${amounts}<div class="signed-next complete">${paid ? "Paid in full" : "Schedule complete"}</div>`;
  }
  const row = (step: Obligation) => {
    const own = bills.length && step.leftCents ? owed.find((one) => one.key === step.id)?.cents ?? 0 : step.leftCents;
    if (own === 0 && step.leftCents) return "";
    const timing = step.part === due.term?.id && step.date ? longDate(step.date)
      : step.status === "today" ? "Due today"
      : step.date ? `${step.status === "overdue" ? "Overdue since" : "Due"} ${longDate(step.date)}`
      : step.due || "No date set";
    const left = own;
    return html`<div class="signed-next ${step.status}">
      <span>${paymentLabel(step, frozen)}<small>${timing}</small></span>
      ${left === undefined ? "" : html`<strong>${amountWithCurrency(left, currency)}${step.cents && left < step.cents ? " left" : ""}</strong>`}
    </div>`;
  };
  const payment = paymentAfterDeadline(due);
  return html`${amounts}${row(due.next)}${payment ? row(payment) : ""}`;
}

/** Refunds by notice as the reader sees them: a bar per step, filled to what comes back, with the last day each holds once the date is known. The step that holds today is lit. */
function ladderView(title: string | undefined, rungs: SettledRung[], mark: (id: string) => Html = () => html``, today = new Date().toISOString().slice(0, 10)): Html {
  const dated = rungs.some((rung) => rung.until);
  // Today's step: the first whose last day hasn't passed, or the last step once they all have.
  const now = dated ? (rungs.find((rung) => rung.until && rung.until >= today) ?? rungs.at(-1))?.id : undefined;
  const back = refundSays;
  return html`<h2 class="lines-title">${title ?? "Cancelling"}</h2>
    <ol class="ladder">
      ${rungs.map(
        (rung) => html`<li class="rung ${rung.id === now ? "now" : ""}">
          <span class="rung-back">${back(rung.percent)}${mark(rung.id)}</span>
          <span class="rung-bar"><i class="p-${Math.round(rung.percent / 10) * 10}"></i></span>
          <span class="rung-when">${rung.span}</span>
          ${rung.until ? html`<span class="rung-until">Cancel by <strong>${longDate(rung.until)}</strong></span>` : ""}
          ${rung.id === now ? html`<span class="rung-now">If you cancelled today</span>` : ""}
        </li>`,
      )}
    </ol>`;
}

/** A term as the reader sees it: how long, and its days as far as they are known. */
function termView(title: string | undefined, term: SettledTerm, mark: (id: string) => Html = () => html``, id = ""): Html {
  const runs = (months: number) => months % 12 === 0 ? `${months / 12} ${months === 12 ? "year" : "years"}` : `${months} ${months === 1 ? "month" : "months"}`;
  const length = runs(term.months);
  const again = term.renewMonths ?? term.months;
  return html`<h2 class="lines-title">${title ?? "Term"}${mark(id)}</h2>
    <dl class="term">
      <div><dt>Runs for</dt><dd>${length}</dd></div>
      <div><dt>Starts</dt><dd>${term.starts ? longDate(term.starts) : term.startsSays}</dd></div>
      <div><dt>${term.renews ? "Then" : "Ends"}</dt><dd>${term.renews ? again === 1 ? html`month to month${term.ends ? html` after <strong>${longDate(term.ends)}</strong>` : ""}` : html`renews for ${runs(again)} at a time${term.ends ? html`, starting after <strong>${longDate(term.ends)}</strong>` : ""}` : term.ends ? longDate(term.ends) : `${length} after it starts`}</dd></div>
      ${term.noticeDays !== undefined ? html`<div><dt>Notice</dt><dd>${term.noticeDays} days${term.noticeBy ? html`, by <strong>${longDate(term.noticeBy)}</strong>` : term.renews ? " before it renews" : ""}</dd></div>` : ""}
    </dl>`;
}

/** "Shown only if …", above a part with a "when", on the sender's pages. */
function onlyIf(part: Doc["parts"][number], doc: Pick<Doc, "parts">): Html {
  return "when" in part && part.when ? html`<p class="when-note">Shown ${whenSays(part.when, doc as Doc)}</p>` : html``;
}

/** The sender reads over a document an assistant wrote for them, before it goes anywhere. */
export function confirmSend(o: { input: Omit<Doc, "id">; token: string; shown: ShownDoc }): Html {
  const { input, shown } = o;
  const { groups } = signingOrder(input.signers);
  const who = (name: string | undefined, email: string | undefined) => html`<div>${name ? html`<strong>${name}</strong>` : ""}<span>${email}</span></div>`;
  return html`<section class="send-review">
    <p class="eyebrow">Review before sending</p>
    <h1>${input.title}</h1>
    <p class="sub">For ${input.to.name} · ${input.date}${input.expiresAt ? html`<br>Expires ${when(input.expiresAt)}` : ""}</p>
    <dl class="send-people">
      <dt>From</dt><dd>${who(input.from.name, input.from.email)}</dd>
      ${groups.map((group, i) => html`<dt>${groups.length > 1 ? `Step ${i + 1}` : "Signs"}</dt><dd>${group.map(one => who(one.name, one.email))}</dd>`)}
      ${input.cc?.length ? html`<dt>Signed copy</dt><dd>${input.cc.map(one => who(one.name, one.email))}</dd>` : ""}
    </dl>
    <details class="entry-preview" open>
      <summary>Agreement details</summary>
      ${input.parts.map(part => html`${onlyIf(part, input)}${readOver(part, input.currency)}`)}
    </details>
    ${input.parts.some(part => part.kind === "lines") ? html`<dl class="send-prices">
      ${input.tax ? html`<dt>Subtotal</dt><dd>${money(shown.subtotalCents, input.currency)}</dd>
        <dt>${input.tax.label || "Tax"}</dt><dd>${money(shown.taxCents, input.currency)}</dd>` : ""}
      <dt>Starting total</dt><dd>${amountWithCurrency(shown.totalCents, input.currency)}</dd>
    </dl>` : ""}
    <p class="hint">${groups.length > 1 ? "Each signer gets an email when it’s their turn." : "Signing links go out by email."} All listed addresses receive the signed PDF and a link to future updates.</p>
    <form method="post" action="/confirm/${o.token}">
      <button class="entry-action">Send it</button>
    </form>
  </section>`;
}

export function reviewPdfFirst(): Html {
  return html`<section class="entry-intro">
    <h1>Review the original PDF.</h1>
    <p>This draft only includes a file reference. Upload the PDF to check the pages and signature fields.</p>
  </section>
  <section class="entry-panel">
    <a class="entry-action" href="/business/upload">Upload the PDF</a>
    <p class="hint"><a href="/try">Try a different agreement</a></p>
  </section>`;
}

/** Try it on yourself: paste what an assistant wrote, get it in your own inbox, and sign it. */
export function tryIt(o: { text: string; email: string; submission?: string; problems?: Problem[]; warnings?: string[]; error?: string; ready?: Pick<Doc, "title" | "from" | "parts" | "currency">; sentTo?: string; link?: string; open?: { claude: string; chatgpt: string }; mailed?: boolean; title?: string; demo?: boolean; byEmail?: boolean }): Html {
  if (o.sentTo)
    return html`<section class="entry-intro">
      <h1>Now be the client.</h1>
      <p>${o.mailed ? html`We sent “${o.title}” to <strong>${o.sentTo}</strong>.` : html`“${o.title}” is ready to open here.`}</p>
    </section>
    <section class="entry-panel">
      ${o.link ? html`<a class="entry-action" href="${o.link}">Open your agreement</a>` : ""}
      <p class="hint">Review the terms and try signing. ${o.demo ? "This demo shows your code on screen." : "Your signing code goes to your email."}</p>
    </section>
    ${o.open ? html`<p class="entry-extra"><a href="${o.open.claude}" target="_blank" rel="noopener">Open in Claude</a> or <a href="${o.open.chatgpt}" target="_blank" rel="noopener">Open in ChatGPT</a></p>` : ""}
    ${o.byEmail ? html`<p class="entry-extra">Ready to send your own? <a href="/business/build">Start an agreement</a></p>` : ""}`;
  return html`<section class="entry-intro">
    <h1>Try the client view.</h1>
    ${o.ready
      ? html`<p>See how it feels to review and sign an agreement. Only your email below receives the link and signed copy.</p>`
      : html`<p>Paste the agreement your assistant wrote or <a href="/try?example=fence">start with a sample quote</a>.</p>`}
  </section>
  <section class="entry-panel">
    ${notice("error", o.error)}
    ${o.problems?.length
      ? html`<div class="notice error" role="alert"><p>Paste these details back into your chat.</p><ul>${o.problems.map((one) => html`<li><code>${one.at}</code> · ${one.problem}</li>`)}</ul></div>`
      : ""}
    ${o.ready ? html`<h2>${o.ready.title}</h2><p class="sub">From ${o.ready.from.name}</p>
      <details class="entry-preview"><summary>Read it over first</summary>
        ${o.ready.parts.map((part) => html`${onlyIf(part, o.ready!)}${readOver(part, o.ready!.currency)}`)}
      </details>
      ${o.warnings?.length ? html`<div class="notice" role="status"><p><strong>Check these first</strong></p><ul>${o.warnings.map((one) => html`<li>${one}</li>`)}</ul></div>` : ""}` : ""}
    <form method="post" action="/try">
      ${o.submission ? html`<input type="hidden" name="submission" value="${o.submission}">` : ""}
      ${o.ready
        ? html`<input type="hidden" name="document" value="${o.text}">`
        : html`<label class="field"><span>Your agreement</span>
          <textarea name="document" rows="6" required spellcheck="false" placeholder='{ "yesdoc": 1, "title": ... }'>${o.text}</textarea></label>`}
      <label class="field"><span>Your email</span>
        <input type="email" name="email" value="${o.email}" autocomplete="email" placeholder="you@company.com" required></label>
      <button class="entry-action">Email me the agreement</button>
    </form>
    ${o.ready ? "" : html`<p class="hint">We’ll send the link only to you.</p>`}
  </section>`;
}

export function confirmSent(o: { input: Pick<Doc, "title" | "signers">; link: string; mailed?: boolean; retry?: Doc["signers"]; pending: boolean }): Html {
  const { groups } = signingOrder(o.input.signers);
  const first = inList(groups[0]!.map(one => one.name));
  const later = groups.slice(1).flat();
  return html`<section class="send-review">
    <p class="eyebrow">${o.input.title}</p>
    <h1>${o.mailed ? "Sent." : o.pending ? "Sending…" : "Check delivery"}</h1>
    <p>${o.mailed ? `We emailed the agreement link to ${first}.` : o.pending ? "" : "Email delivery is unconfirmed."}</p>
    ${later.length && o.mailed ? html`<p>${inList(later.map(one => one.name))} ${later.length === 1 ? "gets" : "get"} an email when it’s their turn.</p>` : ""}
    ${o.pending ? html`<p class="hint">An email attempt is in progress. Refresh this page to check delivery.</p>` : o.retry?.length ? html`
      <form method="post">
        ${o.retry.map(one => html`<input type="hidden" name="signer" value="${one.id}">`)}
        <p>${o.retry.map(one => one.email).join(", ")}</p>
        <button class="entry-action" name="retryEmail" value="1">Retry for ${inList(o.retry.map(one => one.name))}</button>
      </form>` : ""}
    <div class="link-box"><input class="copy" readonly value="${o.link}" aria-label="Agreement link" data-copy-text><button type="button" class="quiet small" data-copy-button>Copy</button></div>
    <p class="hint">Anyone with the link can read the agreement.</p>
    <p><a class="send-open" href="${o.link}">Open the agreement</a></p>
  </section>`;
}

export function signIn(
  options: {
    error?: string;
    byEmail?: boolean;
    sentTo?: string;
    demoLink?: string;
    demoCode?: string;
    reviewer?: boolean;
    chatGPTListing?: boolean;
    /** On the way to connecting an assistant: signing in here allows it. */
    connecting?: { name: string; backTo?: string; consent: string };
    /** On the way to sending an agreement. */
    sending?: boolean;
    /** The address this browser last signed in with, offered again. */
    lastEmail?: string;
    /** Where the waiting page goes once this browser is signed in (by the email's link, in another tab). */
    then?: string;
  } = {},
): Html {
  const c = options.connecting;
  const setup = options.then?.startsWith("/connect");
  const offerChatGPT = setup && options.chatGPTListing && !c && !options.error;
  const building = options.then === "/business/build";
  const heading = c ? html`Connect ${c.name} to YesDoc` : setup ? "Connect your AI" : options.sending ? "Confirm your email to send" : "Sign in to YesDoc.";
  const lead = c ? html`Use your YesDoc email. We’ll create an account if you’re new.`
    : offerChatGPT ? "Use the same YesDoc email for each assistant."
    : setup ? "Use the same YesDoc email for each assistant. Once you sign in, choose your AI and approve access."
    : options.sending ? "Confirm your address to return to the agreement and send it."
    : building ? "Create your first draft. You’ll review it before anyone else sees it."
    : "Open your agreements or start a new one.";
  const allowing = c ? html`<input type="hidden" name="allowing" value="${c.consent}">` : "";
  if (options.byEmail && options.sentTo)
    return html`<section class="entry-intro">
      <h1>${c || options.sending ? heading : "Check your email."}</h1>
      <p>${options.error ? "Enter the 6-digit code for" : "We emailed a 6-digit code to"} <strong>${options.sentTo}</strong>.${c ? "" : " You can also use the link in your email."}</p>
    </section>
    <section class="entry-panel">
      ${notice("error", options.error)}
      ${options.demoCode ? html`<p class="notice info">Use this demo code <strong>${options.demoCode}</strong> or <a href="${options.demoLink}">open the demo link</a>.</p>` : ""}
      ${c ? assistantPermissions() : ""}
      <form method="post" action="/business/signin" data-code-form data-wait-for-link="${options.then ?? "/business"}">
        <input type="hidden" name="email" value="${options.sentTo}">
        ${allowing}
        <label class="field"><span>Verification code</span><input class="code-box" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="64" required autofocus placeholder="123456" data-code ${c ? "" : "data-code-submit"}></label>
        ${c?.backTo ? html`<p class="hint">Allowing access sends you back to <strong>${c.backTo}</strong>.</p>`
          : c ? html`<p class="hint">Only connect your own assistant. Its drafts will move to this account. Nothing will be sent.</p>` : ""}
        <button class="entry-action">${c ? html`Connect ${c.name}` : "Continue"}</button>
      </form>
      <form method="post" action="/business/signin" class="code-options">
        <input type="hidden" name="email" value="${options.sentTo}">
        <button>Send a new code</button>
        <a href="/business/signin">Change email</a>
      </form>
    </section>
    <p class="entry-extra">Your code expires in 15 minutes. Check your spam folder if you don’t see it.</p>`;
  const key = html`<form method="post" action="/business/signin">
    <label class="field"><span>Business key</span><input name="key" type="password" autocomplete="current-password" required ${options.byEmail ? "" : "autofocus"}></label>
    <button class="entry-action">Sign in</button>
  </form>`;
  return html`<section class="entry-intro">
    <h1>${heading}</h1>
    <p>${lead}</p>
    ${c ? html`<p class="hint">Only continue if you started this in ${c.name}. ${c.backTo ? html`You’ll return to <strong>${c.backTo}</strong>.` : "You’ll review your saved draft before sending."}</p>` : ""}
  </section>
  <section class="entry-panel">
    ${notice("error", options.error)}
    ${offerChatGPT ? html`${chatGPTLink("Open in ChatGPT", "entry-action launch-chatgpt")}
      <p class="connect-divider">For other assistants</p>` : ""}
    ${options.byEmail ? html`<form method="post" action="/business/signin">
      <label class="field"><span>Your email</span><input name="email" type="email" autocomplete="email" value="${options.lastEmail ?? ""}" placeholder="you@company.com" required ${offerChatGPT ? "" : "autofocus"}></label>
      <button class="entry-action">Email me a code</button>
      ${c ? "" : html`<p class="hint">We’ll create an account if you’re new here.</p>`}
    </form>` : key}
  </section>
  ${options.reviewer && c?.backTo ? html`<details class="entry-extra admin-access">
    <summary>Reviewer sign-in</summary>
    <form method="post" action="/business/signin">
      <label class="field">Reviewer passcode<input type="password" name="key" required autocomplete="current-password"></label>
      <button class="entry-action">Continue to approval</button>
    </form>
  </details>` : ""}
  ${options.byEmail && !c ? html`<details class="entry-extra admin-access">
    <summary>Admin sign-in</summary>
    ${key}
  </details>` : ""}`;
}

export function signInConfirm(email: string, token: string): Html {
  return html`<section class="entry-intro">
    <h1>Sign in to YesDoc.</h1>
    <p>Sign in as <strong>${email}</strong>?</p>
  </section>
  <form class="entry-panel" method="post" action="/business/signin/${token}">
    <button class="entry-action">Sign in</button>
  </form>
  <p class="entry-extra"><a href="/business/signin">Use another email</a></p>`;
}

/** What the link shows once the sender took the agreement back: no terms, only that it is over. */
export function withdrawnPage(doc: Pick<Doc, "title" | "from">, withdrawn: NonNullable<DocState["withdrawn"]>): Html {
  return html`<section class="card narrow">
    <h1>${doc.from.name} withdrew this agreement</h1>
    <p>“${doc.title}” was withdrawn ${when(withdrawn.at)}, before everyone signed. It can no longer be signed.</p>
    ${withdrawn.note ? html`<blockquote>${paragraphs(withdrawn.note)}</blockquote>` : ""}
    ${doc.from.email ? html`<p>Questions? <a href="mailto:${encodeURIComponent(doc.from.email).replace("%40", "@")}">Email ${doc.from.name}</a></p>` : ""}
  </section>`;
}

export function message(title: string, text: string, back?: { href: string; label: string }): Html {
  return html`<section class="card narrow">
    <h1>${title}</h1>
    <p>${text}</p>
    ${back ? html`<p><a class="button quiet" href="${back.href}">${back.label}</a></p>` : ""}
  </section>`;
}

/** The setup page never needs a private notes URL or access to an agreement to check a connection. */
export function connectPage(o: {
  email: string; address: string; publicUrl: string; reference?: string; here?: string; chatGPTListing?: boolean;
  connections?: { name: string; mark: AgentMark; id: string }[];
  back?: { href: string; title: string }; routine: string; events?: boolean; prompt?: string; pdf?: boolean;
}): Html {
  const copy = (value: string, label: string, prompt = false) => html`<div class="copy-row">
    <textarea readonly spellcheck="false" rows="${prompt ? 3 : 2}" class="${prompt ? "say-this" : "copy-address"}" aria-label="${label}">${value}</textarea>
    <button type="button" class="quiet" data-copy="${value}" aria-live="polite">Copy</button>
  </div>`;
  const link = o.back ? new URL(o.back.href.split(/[?#]|\/notes\//, 1)[0]!, o.publicUrl).href : undefined;
  const connections = o.connections ?? [];
  const names = [...new Set(connections.map(g => g.name))];
  const prompt = o.prompt ?? "Use YesDoc to draft a quote. Ask me about the work and the price first. Show me the draft before sending.";
  const manual = copy(o.address, "YesDoc’s connector address");
  return html`<section class="narrow connect" data-setup data-reference="${o.reference}" data-known="${connections.map(g => g.id).join(",")}">
    <h1>${connections.length ? "Your AI connections" : "Connect your AI"}</h1>
    <form class="connect-account" method="post" action="/business/signout">
      <strong>${o.email}</strong><button class="link" name="setup" value="${o.here ?? "/connect"}">Use another account</button>
    </form>
    ${names.length ? html`<p class="connect-grants">${names.join(" · ")} <a href="/business/account#ai">Manage access</a></p>` : ""}
    ${connections.length ? html`<h2>Connect another AI</h2>` : ""}
    <div class="connect-pick">
      <details name="ai" data-provider="chatgpt">
        <summary>${agentMark("chatgpt", 20)} ChatGPT</summary>
        <div class="connect-steps">
          ${o.chatGPTListing ? html`<p>Connect YesDoc, then type <strong>@</strong> and choose <strong>YesDoc</strong> in a new chat.</p>
            <p>${chatGPTLink("Open in ChatGPT", "button launch-chatgpt")}</p>`
            : html`<p>Choose <strong>Add custom MCP server</strong> if your workspace offers it. Paste this address and approve access.</p>
              ${manual}`}
        </div>
      </details>
      <details name="ai" data-provider="claude">
        <summary>${agentMark("claude", 20)} Claude</summary>
        <div class="connect-steps">
          <p>Choose YesDoc in Connectors. If it’s missing, select <strong>Add custom connector</strong> and paste this address.</p>
          ${manual}
          <p><a class="button" href="https://claude.ai/settings/connectors" target="_blank" rel="noopener noreferrer">Open Claude connectors</a></p>
        </div>
      </details>
      <details name="ai" data-provider="claude">
        <summary>${agentMark("claude", 20)} Claude Code</summary>
        <div class="connect-steps">
          <p>Run <code>/mcp</code>. If YesDoc is listed, select it and sign in.</p>
          <p>Otherwise, run this in your terminal, then use <code>/mcp</code> in Claude Code.</p>
          ${copy("claude mcp add --transport http yesdoc " + o.address, "Claude Code command")}
        </div>
      </details>
      <details name="ai" data-provider="grok">
        <summary>${agentMark("grok", 20)} Grok</summary>
        <div class="connect-steps"><p>In your private bot, select YesDoc or add this remote MCP server with OAuth if supported. Set up scheduled checks separately.</p>${manual}</div>
      </details>
      <details name="ai" data-provider="other">
        <summary>${agentMark("other", 20)} Another AI</summary>
        <div class="connect-steps"><p>Select YesDoc if it’s listed. Otherwise, add this remote MCP server with OAuth.</p>${manual}</div>
      </details>
    </div>
    <p class="hint">Approve access and enter your code only on YesDoc.</p>
    <div class="connect-status" aria-live="polite"><span data-connect-wait></span> <button type="button" class="link" data-retry hidden>Try again</button></div>
    <div class="connect-next">
      <h2>${link ? "Review this agreement" : o.pdf ? "Prepare a PDF" : "Start in your chat"}</h2>
      ${link ? html`<p>Select YesDoc in chat and paste this link.</p>${copy(link, "Agreement link")}`
        : o.pdf ? html`<p>Ask for a saved form or attach a blank PDF if your chat supports uploads. Check the signer and fields before sending.</p>`
        : html`<p>Describe the work or paste your agreement link.</p>
          ${copy(prompt, "Draft prompt", true)}`}
      <p><a href="${o.back?.href ?? (o.pdf ? "/business/upload" : "/business/build")}">${o.back ? "Back to " + o.back.title : "Continue in your browser"} →</a></p>
    </div>
    <details><summary>Check your connection</summary>
      <p>Ask your AI to check your YesDoc account reference with <code>get_schema</code>. It should match <strong>${o.reference}</strong>.</p>
      <p>If tools are missing, refresh YesDoc in your AI’s settings and try a fresh chat. <a href="/support">Get help</a></p>
    </details>
    <details><summary>${o.events ? "Hear when a client does something" : "Optional daily inbox check"}</summary>
      ${o.events ? html`<p class="hint">ChatGPT can tell you as it happens. Ask it to alert you when a client gives notice or asks for something in YesDoc. With any other AI, use the daily check.</p>` : ""}
      <p class="hint">If your assistant supports scheduled tasks, ask it to check your YesDoc inbox.</p>
      ${copy(o.routine, "Daily inbox prompt", true)}
    </details>
  </section>`;
}

// The business side.

export type ListRow = {
  docId: string;
  focus?: { label: string; anchor: string };
  balance?: string;
  /** What the client last did about the term, such as giving notice. */
  news?: string;
  title: string;
  to: string;
  status: DocState["status"];
  rev: number;
  at: string;
  change?: boolean;
  expiresAt?: string;
  expired?: boolean;
  signedCount?: number;
  signerCount?: number;
  upNext?: string;
};

export type WaitingRow = { id: string; kind: string; title: string; at: string };

export type DraftRow = { id: string; title: string; to: string; at: string; href: string; revises?: boolean };

function assistantPermissions(): Html {
  return html`<div class="permissions">
    <p>This assistant can read sent and received agreements, draft changes for you to review, leave notes and answer questions.</p>
    <p>It can <strong>send agreements</strong>, reply to requests and <strong>record payments or refunds</strong>. This may email recipients. It cannot sign for you.</p>
    <p class="hint">Disconnect in Account. <a href="/privacy#ai" target="_blank" rel="noopener">What’s shared</a></p>
  </div>`;
}

/** The page where a business allows an assistant to connect. `fields` go back with the answer. */
export function connectAssistant(options: { name: string; backTo: string; as?: string; stale?: boolean; fields: [string, string][] }): Html {
  return html`<section class="entry-intro">
    <h1>Connect ${options.name} to YesDoc</h1>
    <p>${options.as ? html`Signed in as <strong>${options.as}</strong>` : "Access to this YesDoc install’s documents"}</p>
  </section>
  <section class="entry-panel">
    ${notice("error", options.stale ? "The account or request changed, or this approval expired. Check the details and approve again." : null)}
    ${assistantPermissions()}
    <p class="hint">Only allow a request you started. You’ll return to <strong>${options.backTo}</strong>.</p>
    <form method="post" action="/oauth/authorize">
      ${options.fields.map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}">`)}
      <div class="consent-actions">
        <button class="entry-action" name="answer" value="allow">Allow</button>
        <button class="entry-action quiet" name="answer" value="deny">Don't allow</button>
      </div>
      <div class="code-options"><button name="answer" value="switch">Use another account</button></div>
    </form>
  </section>`;
}

/** Recovery for a draft started by an older, unverified assistant connection. */
export function recoverProposal(o: { id: string; email: string; name: string; sent: boolean; error?: string }): Html {
  return html`<section class="card narrow">
    <h1>Connect ${o.name} to review this draft</h1>
    <p>This draft started before you signed in. Only continue if you created it in your own assistant.</p>
    <p>Connecting moves this assistant’s drafts to <strong>${o.email}</strong>. You’ll review the proposal before sending anything.</p>
    ${assistantPermissions()}
    ${notice("error", o.error)}
    ${o.sent ? html`<form method="post" action="/business/proposed/${o.id}/connect">
      <label class="field"><span>Code emailed to ${o.email}</span><input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required autofocus></label>
      <button name="answer" value="connect">Connect and review</button>
    </form>` : ""}
    <form method="post" action="/business/proposed/${o.id}/connect">
      <button class="${o.sent ? "quiet" : "wide"}" name="answer" value="email">${o.sent ? "Send a new code" : "Email me a code"}</button>
    </form>
    <p><a href="/business">Back to agreements</a></p>
  </section>`;
}

/** On the way back to the assistant, in case the browser doesn't move on by itself. */
export function backTo(name: string, host: string, to: string): Html {
  return html`<section class="card narrow auth">
    <h1>Back to ${name}…</h1>
    <p class="sub">If nothing happens, <a href="${to}">go back to ${host}</a>.</p>
  </section>`;
}

export type AssistantRow = { grant: string; clientName: string; since: string };

/** How long ago, said the short way: "just now", "4 min ago", "3 h ago", "Dec 1". The exact time is on hover. */
function ago(iso: string, now = new Date()): Html {
  const at = new Date(iso);
  const minutes = Math.round((now.getTime() - at.getTime()) / 60_000);
  const text =
    Number.isNaN(at.getTime()) ? iso
    : minutes < 1 ? "just now"
    : minutes < 60 ? `${minutes} min ago`
    : minutes < 24 * 60 ? `${Math.round(minutes / 60)} h ago`
    : minutes < 7 * 24 * 60 ? `${Math.round(minutes / (24 * 60))} d ago`
    : at.toLocaleDateString("en-CA", { timeZone: "UTC", month: "short", day: "numeric", ...(at.getUTCFullYear() !== now.getUTCFullYear() ? { year: "numeric" } : {}) });
  return html`<time datetime="${iso}" title="${Number.isNaN(at.getTime()) ? iso : `${at.toLocaleString("en-CA", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" })} UTC`}">${text}</time>`;
}

/** Where an agreement stands, as a dot and a word. */
const pill = (status: DocState["status"], change = false, expired = false, asked = false, declined = false) =>
  expired && status !== "signed" && status !== "withdrawn"
    ? html`<span class="pill expired">Expired</span>`
    : asked && status !== "withdrawn"
      ? html`<span class="pill focus">${declined ? "Declined" : "Review request"}</span>`
    : change
      ? html`<span class="pill change">Change order out</span>`
      : html`<span class="pill ${status}">${{ open: "Out for signing", frozen: "Signing now", signed: "Signed", withdrawn: "Withdrawn" }[status]}</span>`;

/** The ways to start an agreement, as the empty page shows them: one live draft, built from your own AI or here, or the sample. */
type BuildOptions = { chatGPTListing?: boolean; mcpUrl?: string; selfServe?: boolean; studio: boolean; drafts?: DraftRow[]; usuals?: UsualRow[]; query?: string; after?: string; older?: string };

export function businessList(rows: ListRow[], broken: number, waiting: WaitingRow[], show: string, options: BuildOptions): Html {
  const query = options.query?.trim() ?? "";
  const paged = !!(options.after || options.older);
  // A new sender can start the same way from Sign in or from New agreement.
  if (!paged && !rows.length && !query && !broken && !waiting.length && !options.drafts?.length && !options.usuals?.length) return buildStart(options);
  if (!["attention", "out", "signed"].includes(show)) show = "";
  rows = rows.slice().sort((a, b) => Number(!!b.focus) - Number(!!a.focus) || b.at.localeCompare(a.at));
  const attention = rows.filter(row => row.focus);
  const out = rows.filter((row) => !row.expired && row.status !== "withdrawn" && (row.status !== "signed" || row.change));
  const signed = rows.filter((row) => row.status === "signed" || row.change);
  const shown = show === "attention" ? attention : show === "out" ? out : show === "signed" ? signed : rows;
  const tabHref = (key: string, after?: string) => {
    const params = new URLSearchParams();
    if (key) params.set("show", key);
    if (query) params.set("q", query);
    if (after) params.set("after", after);
    const qs = params.toString();
    return qs ? `/business?${qs}` : "/business";
  };
  const tab = (key: string, label: string, count: number) =>
    html`<a href="${tabHref(key, options.after)}"${show === key ? html` aria-current="true"` : ""}>${label} <span class="count">${count}</span></a>`;
  return html`<header class="page-head list-head">
      <div>
        <h1>Agreements</h1>
        ${query ? html`<p class="sub">${rows.length} ${rows.length === 1 ? "agreement" : "agreements"} matching “${query}”${paged ? " on this page" : ""}</p>` : ""}
        ${paged ? html`<p class="hint">Counts apply to this page. ${options.after ? html`<a href="${tabHref(show)}">Back to newest</a>` : ""}</p>` : ""}
      </div>
    </header>
    ${!query && !show && options.usuals?.length ? html`<details class="list-resume"><summary>Start from your usual</summary><div class="usual-strip">${usualChips(options.usuals)}<a class="usual-manage" href="/business/usual">Manage</a></div></details>` : ""}
    ${notice("error", broken ? `${broken} ${broken === 1 ? "document" : "documents"} could not be read and ${broken === 1 ? "is" : "are"} not listed.` : null)}
    ${
      !show && !query && waiting.length
        ? html`<section class="waiting-list" aria-labelledby="waiting-h">
            <h2 id="waiting-h"><span class="mark">Waiting for you</span> <span class="count">${waiting.length}</span></h2>
            <p class="hint">Ready for you to read and send.</p>
            <ul class="rows">
              ${waiting.map(
                (row) => html`<li><a class="row" href="/business/proposed/${row.id}">
                  <span class="row-main"><strong>${row.title}</strong><span class="row-sub">Proposed ${row.kind}</span></span>
                  <span class="row-end">${ago(row.at)}<span class="row-go">Review</span></span>
                </a></li>`,
              )}
            </ul>
          </section>`
        : ""
    }
    ${
      !show && !query && options.drafts?.length
        ? html`<details class="waiting-list drafts-list list-resume"${rows.length ? "" : " open"}>
            <summary>Drafts in progress <span class="count">${options.drafts.length}</span></summary>
            <ul class="rows">
              ${options.drafts.map(
                (row) => html`<li><a class="row" href="${row.href}">
                  <span class="row-main"><strong>${row.title}</strong><span class="row-sub">${row.revises ? "Draft change" : "Draft"}${row.to ? ` · for ${row.to}` : ""}</span></span>
                  <span class="row-end">${ago(row.at)}<span class="row-go">Continue</span></span>
                </a></li>`,
              )}
            </ul>
          </details>`
        : ""
    }
    ${
      !paged && rows.length === 0 && !query
        ? ""
        : html`<div class="list-controls">
            <nav class="tabs" aria-label="Show">${tab("", "All", rows.length)}${paged || attention.length || show === "attention" ? tab("attention", "Needs attention", attention.length) : ""}${tab("out", "Waiting", out.length)}${tab("signed", "Signed", signed.length)}</nav>
            <form class="search-bar" method="get" action="/business" role="search">
              ${show ? html`<input type="hidden" name="show" value="${show}">` : ""}
              <input type="search" name="q" value="${query}" placeholder="Find a job or client" aria-label="Search agreements" maxlength="120">
              <button class="quiet small">Search</button>
              ${query ? html`<a class="search-clear" href="${show ? `/business?show=${show}` : "/business"}">Clear</a>` : ""}
            </form>
          </div>
          ${
            shown.length
              ? html`<ul class="rows docs">
                  ${shown.map(
                    (row) => html`<li><a class="row" href="/business/d/${row.docId}${row.focus?.anchor ?? ""}">
                      <span class="row-main"><strong>${row.title}</strong><span class="row-sub">${row.to}${row.rev > 1 ? ` · revision ${row.rev}` : ""}${
                        row.signerCount && row.status !== "signed" ? ` · ${row.signedCount ?? 0}/${row.signerCount} signed` : ""
                      }${row.upNext ? ` · Up next: ${row.upNext}` : ""}${row.balance ? ` · ${row.balance}` : ""}${row.news ? html` · <b class="row-news">${datesOut(row.news)}</b>` : ""}${row.focus && row.change ? " · Change pending" : row.focus && row.status === "signed" ? " · Signed" : ""}</span></span>
                      <span class="row-end">${row.focus ? html`<span class="pill focus">${row.focus.label}</span>` : pill(row.status, row.change, row.expired)}${ago(row.at)}</span>
                    </a></li>`,
                  )}
                </ul>`
              : html`<p class="rows-none">${!rows.length && query ? html`No agreements match “${query}”${paged ? " on this page" : ""}. <a href="/business">Show all agreements</a>` : show === "attention" ? "Nothing needs your attention in this view." : show === "signed" ? "No signed agreements in this view." : "Nothing is out for signing in this view."}</p>`
          }
          ${options.older ? html`<p class="actions"><a class="quiet" rel="next" href="${tabHref(show, options.older)}">${query ? "Search older agreements" : "Older agreements"} →</a></p>` : ""}`
    }
`;
}

export type AccountView = {
  reference?: string;
  /** The address signed in with. None for the holder of the install's business key. */
  email?: string;
  /** The connector address an AI adds, when this install has one by sign-in. */
  mcpUrl?: string;
  grants: AssistantRow[];
  /** An assistant was just disconnected. */
  done?: boolean;
  /** The install takes a fixed connector key instead of sign-in. */
  connectorKey?: boolean;
  /** The weekly email, where there is an address to send it to. `next` when it is on. */
  weekly?: { next?: string };
};

/** Who you are signed in as, the AIs that work for you, and signing out. */
export function account(o: AccountView): Html {
  const initial = (o.email ?? "Y").trim().charAt(0).toUpperCase();
  return html`<header class="page-head">
      <div>
        <h1>Account</h1>
      </div>
    </header>
    <section class="acct-who" aria-label="Signed in as">
      <span class="acct-avatar" aria-hidden="true">${initial}</span>
      <div class="acct-id">
        <strong>${o.email ?? "This install's owner"}</strong>
        ${o.reference ? html`<span>Account reference <code>${o.reference}</code></span>`
          : html`<span>${o.email ? "Signed in by email" : "Signed in with the install's business key."}</span>`}
      </div>
      <form method="post" action="/business/signout"><button class="quiet small">Sign out</button></form>
    </section>
    ${
      o.mcpUrl
        ? html`<section class="acct-section" id="ai" aria-labelledby="ai-h">
            <div class="acct-section-head">
              <h2 id="ai-h">AI connections</h2>
              <p>Connected apps can read and send agreements and record payments.</p>
            </div>
            ${notice("ok", o.done ? "Connection removed." : null)}
            ${
              o.grants.length
                ? html`<ul class="rows grants">
                    ${o.grants.map(
                      (row, i) => html`<li class="grant">
                        <span class="grant-icon" aria-hidden="true">${row.clientName.trim().charAt(0).toUpperCase()}</span>
                        <span class="row-main" id="grant-${i}"><strong>${row.clientName}</strong><span class="row-sub">Connected <time datetime="${row.since}" data-local>${row.since.slice(0, 16).replace("T", " ")} UTC</time> · <code>ID ${row.grant.slice(-5)}</code></span></span>
                        <form method="post" action="/business/assistants/${row.grant}/disconnect"><button class="quiet small" aria-describedby="grant-${i}">Disconnect</button></form>
                      </li>`,
                    )}
                  </ul>`
                : html`<p class="hint">No apps connected.</p>`
            }
            ${o.reference ? html`<p><a class="button" href="/connect">${o.grants.length ? "Connect another AI" : "Connect your AI"}</a></p>` : ""}
            <details><summary>Manual setup</summary><div class="connect-address">
              <code data-copy-text>${o.mcpUrl}</code>
              <button type="button" class="quiet small" data-copy-button>Copy</button>
            </div></details>
          </section>`
        : o.connectorKey
          ? html`<section class="acct-section" id="ai" aria-labelledby="ai-h"><div class="acct-section-head"><h2 id="ai-h">Your AI</h2><p>An AI holding this install's connector key can read your agreements and write new ones at <code>/mcp</code>.</p></div></section>`
          : ""
    }
    ${o.weekly ? html`<section class="acct-section" id="weekly" aria-labelledby="weekly-h">
      <div class="acct-section-head">
        <h2 id="weekly-h">Weekly email</h2>
        <p>On Mondays: what needs you, what is due that week and who still has to sign. Nothing comes in a quiet week.</p>
      </div>
      <form method="post" action="/business/account/weekly" class="acct-weekly">
        <button class="quiet small" name="on" value="${o.weekly.next ? "0" : "1"}">Turn ${o.weekly.next ? "off" : "on"}</button>
        ${o.weekly.next ? html`<span class="hint">On. The next one is ${dayOf(o.weekly.next)}.</span>` : ""}
      </form>
    </section>` : ""}`;
}

/** A document as its sender wrote it, to read before sending: what the
 * client will see and what they will be asked. */
function preview(doc: Doc, shown: ShownDoc, lead: Html = html``, withdrawn = false): Html {
  // With nothing marked, the first of a group is where the client starts.
  const lines = doc.parts.flatMap((part) => (part.kind === "lines" ? part.items : []));
  const starts = (item: (typeof lines)[number]) => (lines.find((one) => one.group === item.group && one.on) ?? lines.find((one) => one.group === item.group)) === item;
  const cash = (amount: number) => money(amount, doc.currency);
  const asked = (text: string) => html`<p class="asked"><span class="badge">The client answers</span> ${text}</p>`;
  return html`<article class="paper preview">
    ${withdrawn ? docHeader(doc, "withdrawn") : docHeader(doc, `for ${inList(doc.signers.map((signer) => signer.name))} to sign`, doc.expiresAt)}
    ${lead}
    ${doc.parts.map((part) => html`${onlyIf(part, doc)}${previewPart(part)}`)}
    ${
      hasLines(doc)
        ? html`<dl class="totals">
            <div><dt>Subtotal</dt><dd>${cash(shown.subtotalCents)}</dd></div>
            ${doc.tax ? html`<div><dt>${doc.tax.label ?? "Tax"} (${rateSays(doc.tax)})${doc.tax.number ? html` <small>no. ${doc.tax.number}</small>` : ""}</dt><dd>${cash(shown.taxCents)}</dd></div>` : ""}
            <div class="total"><dt>Total as it starts${doc.currency === "CAD" || doc.currency === "USD" ? ` (${doc.currency})` : ""}</dt><dd>${cash(shown.totalCents)}</dd></div>
          </dl>`
        : ""
    }
  </article>`;

  function previewPart(part: Doc["parts"][number]): Html {
      switch (part.kind) {
        case "heading":
          return html`<h2>${part.text}</h2>`;
        case "text":
          return paragraphs(part.text);
        case "notice":
          return html`<div class="notice info">${paragraphs(part.text)}</div>`;
        case "lines":
          return html`${part.title ? html`<h2 class="lines-title">${part.title}</h2>` : ""}
            <ul class="items">
              ${part.items.map(
                (item) => html`<li class="item${item.kind === "optional" && !item.on ? " off" : ""}">
                  <span class="what">
                    <span class="text">${item.text}</span>
                    <span class="detail">
                      ${item.qty === 1 && !item.unit ? "" : html`<span>${item.qty}${item.unit ? ` ${unitWord(item.qty, item.unit)}` : ""} at ${cash(item.unitCents)}</span>`}
                      ${item.kind === "optional" ? html`<span class="badge">Optional, starts ${item.on ? "on" : "off"}</span>` : ""}
                      ${item.kind === "choice" ? html`<span class="badge">One of ${item.group}${starts(item) ? ", picked to start" : ""}</span>` : ""}
                      ${item.qtyRange ? html`<span class="badge">Client sets ${item.qtyRange.min} to ${item.qtyRange.max}</span>` : ""}
                    </span>
                  </span>
                  <span class="amount">${cash(item.qty * item.unitCents)}</span>
                </li>`,
              )}
            </ul>`;
        case "choice":
          return asked(`${part.ask} (${part.options.map((option) => (option.id === part.picked ? `${option.text}, picked to start` : option.text)).join(" / ")})`);
        case "field":
          return asked(`${part.ask} (${part.type}${part.required === false ? ", optional" : ""})`);
        case "acknowledge":
          return html`<p class="asked"><span class="badge">The client must tick</span> ${part.text}</p>`;
        case "schedule": {
          const settled = shown.parts.find((one) => one.id === part.id);
          return scheduleTable(part.title, settled?.kind === "schedule" ? settled.steps : [], doc.currency);
        }
        case "ladder": {
          const settled = shown.parts.find((one) => one.id === part.id);
          return settled?.kind === "ladder" ? ladderView(part.title, settled.rungs) : html``;
        }
        case "term": {
          const settled = shown.parts.find((one) => one.id === part.id);
          return settled?.kind === "term" ? termView(part.title, settled.term) : html``;
        }
      }
  }
}

/** What the assistant proposed, for a person to send or dismiss. */
export function proposedPage(options: {
  proposal: Proposal;
  accountCopy?: string;
  doc?: Doc;
  view?: { shown: ShownDoc; todo: Problem[] };
  problems: string[];
  /** Allowed, but maybe not meant: the sender reads it before sending. */
  warnings?: string[];
  /** The draft this came from, when it has been edited since: that is the one to send. */
  newer?: string;
  changed?: Change[];
  moved: boolean;
  mails: boolean;
  error?: string;
  /** Where YesDoc's plain read of the proposal is served: the sender reads it before sending, as the client will. */
  plainRead?: string;
}): Html {
  const { proposal, doc, view, changed } = options;
  const steps = signingOrder(doc?.signers ?? []).groups;
  const what = { new: "a new agreement", revise: "a revision", change: "a change order" }[proposal.kind];
  const send = { new: "Send to the client", revise: "Send the revision", change: "Send the change order" }[proposal.kind];
  const waiting = proposal.status === "waiting";
  const blocked = !proposal.sentDocId && (options.moved || options.problems.length > 0 || (changed !== undefined && changed.length === 0));
  return html`<a class="back" href="${proposal.docId ? `/business/d/${proposal.docId}` : "/business"}">${backArrow} ${proposal.docId ? "The agreement it changes" : "Agreements"}</a>
    <header class="page-head slim">
      <div>
        <p class="eyebrow"><span class="pill ${proposal.status === "waiting" ? "waiting" : proposal.status === "sent" ? "signed" : "open"}">${{ waiting: "Waiting for you", sent: "Sent", dismissed: "Dismissed" }[proposal.status]}</span><span>Draft of ${what} · ${ago(proposal.at)}${waiting && proposal.kind === "change" ? ". The signed version stands until the client signs the change." : proposal.status === "dismissed" ? ". Dismissed." : ""}</span></p>
        <h1>${proposal.input.title}</h1>
        ${waiting && doc && options.mails ? html`
          ${steps.map((group, index) => html`<p class="hint"><strong>${steps.length > 1 ? `Step ${index + 1}` : "Signers"}</strong> ${group.map(one => `${one.name} <${one.email}>`).join(", ")}</p>`)}
          ${doc.from.email ? html`<p class="hint"><strong>Sender</strong> ${doc.from.email}</p>`
            : options.accountCopy ? html`<p class="hint"><strong>Your signed copy</strong> ${options.accountCopy} · Account email</p>` : ""}
          ${doc.cc?.length ? html`<p class="hint"><strong>Signed copy</strong> ${doc.cc.map(one => one.email).join(", ")}</p>` : ""}
          <p class="hint">After signing, everyone listed here can receive the PDF and the live link, including future updates.</p>` : ""}
      </div>
      ${
        waiting
          ? html`<div class="actions">
              ${options.newer ? html`<a class="button" href="/business/build/${options.newer}">Review the latest draft</a>` : ""}
              ${blocked ? "" : html`<form method="post" action="/business/proposed/${proposal.id}/send"><button class="${options.newer ? "quiet" : ""}">${proposal.sentDocId ? "Finish sending" : options.newer ? "Send this earlier version" : send}</button></form>`}
              ${!options.newer && !proposal.sentDocId && !proposal.input.form ? html`<form method="post" action="/business/build"><input type="hidden" name="proposal" value="${proposal.id}"><button class="${blocked ? "" : "quiet"}">${blocked ? "Open as a draft to fix" : "Edit as a draft"}</button></form>` : ""}
              ${proposal.sentDocId ? "" : html`<form method="post" action="/business/proposed/${proposal.id}/dismiss"><button class="quiet">Dismiss</button></form>`}
            </div>`
          : ""
      }
    </header>
    ${notice("error", options.error)}
    ${waiting && options.newer ? html`<p class="notice info">You changed this draft after it was prepared here. This page still shows the earlier version.</p>` : ""}
    ${options.problems.length ? html`<div class="notice error"><strong>It can't be sent as it is:</strong><ul>${options.problems.map((problem) => html`<li>${problem}</li>`)}</ul></div>` : ""}
    ${options.moved && waiting && !proposal.sentDocId ? notice("error", "The agreement changed after this proposal was prepared. Start a new proposal from the current agreement.") : ""}
    ${proposal.status === "sent" ? html`<p class="notice ok">This was sent. <a href="/business/d/${proposal.sentDocId ?? proposal.docId}">See where it stands</a>.</p>` : ""}
    <div class="doc-grid lead">
      <div class="doc-main">
        ${doc?.form ? formBlock({ form: doc.form, signers: doc.signers, href: `/business/proposed/${proposal.id}/form.pdf`, who: "business" }) : ""}
        ${doc && view ? html`${preview(doc, view.shown)}<p class="hint">${view.todo.length ? `The client has ${view.todo.length} ${view.todo.length === 1 ? "thing" : "things"} to answer before they can sign.` : "The client can sign without answering anything."}</p>` : ""}
      </div>
      <aside class="doc-rail">
        ${waiting && options.warnings?.length ? html`<section class="card"><h2>Check before sending</h2>${options.warnings.map((line) => html`<p>${line}</p>`)}</section>` : ""}
        ${
          changed
            ? html`<section class="card">
                <h2>What would change</h2>
                ${changed.length ? html`<ul>${changed.map((change) => html`<li>${change.say}</li>`)}</ul>` : html`<p>Nothing: this is the same as the agreement in force.</p>`}
              </section>`
            : ""
        }
        ${proposal.note ? html`<section class="card"><h2>${proposal.kind === "new" ? "Note" : "What the client is told"}</h2><p>${proposal.note}</p></section>` : ""}
        ${options.plainRead && doc ? plainReadSlot(options.plainRead, "sender") : ""}
      </aside>
    </div>`;
}

/** What a form is for when it isn't a new document: a revision, or a change order to a signed one. */
export type Revise = { docId: string; title: string; rev: number; change?: boolean; requestText?: string };

const requestContext = (text?: string) => text
  ? html`<aside class="notice info"><strong>Signer’s request</strong>${paragraphs(text)}</aside>`
  : "";

function signedCopyHint(options: { mails: boolean; accountCopy?: string }) {
  return options.mails && options.accountCopy
    ? html`<p class="hint">Leave the sender email blank to receive your signed copy privately at ${options.accountCopy}.</p>`
    : "";
}

export function draftForm(options: { fields: Fields; sendId: string; error?: string; revise?: Revise; mails: boolean; accountCopy?: string }): Html {
  const { fields, revise } = options;
  return html`${revise ? html`<a class="back" href="/business/d/${revise.docId}">${backArrow} ${revise.title}</a>` : ""}
    <header class="page-head">
      <div>
        <h1>${revise ? (revise.change ? "Propose a change" : "Revise it") : "Write it yourself"}</h1>
        <p class="sub">${revise ? (revise.change ? "Edit what's agreed. Your client sees exactly what changed and signs the change." : "Edit it and send. Your client sees what changed at the top.") : "A proposal with priced lines your client can pick from. Or let your AI write it: it's faster."}</p>
      </div>
      ${revise ? "" : html`<div class="actions"><a class="button quiet" href="/business/new?form=1&amp;sample=1">Fill in a sample</a><a class="button quiet" href="/business/new?parts=sample">Write it as parts</a></div>`}
    </header>
    ${notice("error", options.error)}
    ${requestContext(revise?.requestText)}
    ${revise?.change ? notice("info", "This document is signed. Change it below and send: the signer sees exactly what changed and signs the change. Until they do, the signed version stands.") : ""}
    <form method="post" action="${revise ? `/business/d/${revise.docId}/${revise.change ? "change" : "revise"}` : "/business/new"}" class="draft">
      ${revise ? html`<input type="hidden" name="baseRev" value="${revise.rev}">` : html`<input type="hidden" name="sendId" value="${options.sendId}">`}
      ${draftFields(fields)}
      <section class="card">
        <h2>${revise ? (revise.change ? "Send the change order" : "Send the revision") : "Send"}</h2>
        ${
          revise
            ? html`<label class="field"><span>What changed, in a line</span><input name="note" value="${fields.note ?? ""}" required placeholder="Added the booking form you asked about"></label>
                <p class="hint">The signer sees this line at the top of the document. If they were at the sign step, they start again from revision ${revise.rev + 1}.</p>`
            : html`<label class="field"><span>Note for your own record</span><input name="note" value="${fields.note ?? ""}" placeholder="First proposal"></label>`
        }
        <p class="hint">${
          options.mails
            ? "The signer gets an email with their link. You also get the link to share yourself."
            : "No mail service is set, so nothing is emailed. You get the link to share yourself."
        }</p>
        ${signedCopyHint(options)}
        <p><button name="send" value="1">${revise ? (revise.change ? "Send change order" : "Send revision") : "Send"}</button></p>
      </section>
    </form>`;
}

/** Who took a step, after what it was, when the line says. */
function byLine(line: LogLine, draft: Pick<Doc, "signers">): string {
  const by = line.data.actor as RecordActor | undefined;
  if (!by) return "";
  const words = byWords(by, { business: "You", signer: inList(draft.signers.map((one) => one.name)) || "The signer" });
  return ` · by ${words.replace(/^You’s agent/, "your agent").replace(/^You, from a draft their AI wrote/, "you, from a draft your AI wrote").replace(/^You, through/, "you, through").replace(/^You$/, "you")}`;
}

function describe(line: LogLine, currency: string, invoices: DocState["invoices"]): string {
  const invoiceNumber = () => invoices.find(invoice => invoice.i === line.data.i)?.number ?? line.data.i;
  const d = line.data;
  switch (line.kind) {
    case "sent":
      return `Sent revision 1${d.note ? `: ${d.note}` : ""}`;
    case "revised":
      return `Revised to revision ${d.rev}${d.answers ? `, as asked in ask ${d.answers}` : ""}: ${d.note}${d.discards ? ` (version ${d.discards} thrown away)` : ""}`;
    case "frozen":
      return `The signer went to sign revision ${d.rev}: version ${d.n} frozen${d.discards ? ` (version ${d.discards} thrown away)` : ""}`;
    case "code.sent":
      return d.demo ? "Code shown on screen (demo mode)" : `Code sent to ${d.to}`;
    case "code.unsent":
      return `That code could not be delivered: ${d.error}`;
    case "agent.undone":
      return `The signer undid their agent's signature on version ${d.n}: open again`;
    case "code.wrong":
      return `A wrong code was typed, ${d.triesLeft} tries left`;
    case "signature":
      return `Signed as "${d.typedName}"${d.ip ? ` from ${d.ip}` : ""}, others still to sign: version ${d.n} sealed so far${d.demo ? " (demo mode, no proof of who signed)" : ""}`;
    case "signed":
      if (d.byAgent) {
        const by = d.byAgent as { agent: { label: string }; holder: { name: string }; permission: string };
        return `${d.change ? `Change order ${d.change} signed` : "Signed"} for ${by.holder.name} by their agent, ${by.agent.label}, under permission ${by.permission}: version ${d.n} sealed`;
      }
      return `${d.change ? `Change order ${d.change} signed` : "Signed"}${d.signer ? " by the last signer" : ""} as "${d.typedName}"${d.ip ? ` from ${d.ip}` : ""}: version ${d.n} sealed${d.demo ? " (demo mode, no proof of who signed)" : ""}`;
    case "change.proposed":
      return `Change order ${d.k} proposed as revision ${d.rev}${d.answers ? `, as asked in ask ${d.answers}` : ""}: ${d.note}`;
    case "invoice.sent":
      return `Invoice ${invoiceNumber()} sent for ${money(d.amountCents as number, currency)} under version ${d.n}${d.due ? `, due ${d.due}` : ""}${d.note ? `: ${d.note}` : ""}`;
    case "invoice.voided":
      return `Invoice ${invoiceNumber()} voided: ${d.note}`;
    case "payment.received":
      return `Payment of ${money(d.amountCents as number, currency)} recorded on invoice ${invoiceNumber()}${d.note ? `: ${d.note}` : ""}`;
    case "asked":
      if (d.declines) return `The signer declined: ${d.text}`;
      return `The signer asked for a change (ask ${d.r})${d.draft ? ", written out" : ""}: ${d.text}`;
    case "ask.replied":
      return `Replied to ask ${d.r}: ${d.note}`;
    case "term.action": {
      const event = d.event as import("@yesdoc/core").TermEvent;
      return `${event.side === "sender" ? "Sender" : "Signer"} confirmed “${event.summary}”`;
    }
    case "step.done":
      return `Step "${d.step}" marked done${d.note ? `: ${d.note}` : ""}`;
    case "step.reopened":
      return `Step "${d.step}" marked not done`;
    case "withdrawn":
      return `Agreement withdrawn before everyone signed${d.note ? `: ${d.note}` : ""}`;
    case "change.withdrawn":
      return `Change order ${d.k} withdrawn${d.discards ? ` (version ${d.discards} thrown away)` : ""}`;
    default:
      return line.kind;
  }
}

/** The page for writing a document as parts, the way an agent would. */
export function jsonForm(options: { json: string; sendId: string; note?: string; problems?: string[]; revise?: Revise; mails: boolean; accountCopy?: string }): Html {
  const { revise } = options;
  return html`${revise ? html`<a class="back" href="/business/d/${revise.docId}">${backArrow} ${revise.title}</a>` : ""}
    <header class="page-head">
      <div>
        <h1>${revise ? (revise.change ? "Propose a change" : "Revise it") : "Write it as parts"}</h1>
        <p class="sub">The agreement as data: the same parts any AI or agent writes.</p>
      </div>
      ${revise ? "" : html`<div class="actions"><a class="button quiet" href="/business/new?form=1">Use the proposal form</a></div>`}
    </header>
    ${
      options.problems?.length
        ? html`<div class="notice error" role="alert"><p>${options.problems.length === 1 ? "One thing to fix:" : `${options.problems.length} things to fix:`}</p><ul>${options.problems.map((p) => html`<li>${p}</li>`)}</ul></div>`
        : ""
    }
    ${requestContext(revise?.requestText)}
    ${revise?.change ? notice("info", "This document is signed. Change it below and send: the signer sees exactly what changed and signs the change. Until they do, the signed version stands.") : ""}
    <form method="post" action="${revise ? `/business/d/${revise.docId}/${revise.change ? "change" : "revise"}` : "/business/new"}" class="draft">
      <section class="card">
        ${revise ? html`<input type="hidden" name="baseRev" value="${revise.rev}">` : html`<input type="hidden" name="sendId" value="${options.sendId}">`}
        <h2>The document</h2>
        <p class="hint">This is what an agent writes: a list of parts from the YesDoc schema. Parts can be a heading, text, a notice, priced lines, a choice, a field to fill in, or a statement to acknowledge. Leave out "id": it is set when you send.</p>
        <label class="field"><span>Document, as JSON</span><textarea name="json" rows="28" class="code" spellcheck="false" required>${options.json}</textarea></label>
      </section>
      <section class="card">
        <h2>${revise ? (revise.change ? "Send the change order" : "Send the revision") : "Send"}</h2>
        ${
          revise
            ? html`<label class="field"><span>What changed, in a line</span><input name="note" value="${options.note ?? ""}" required></label>`
            : html`<label class="field"><span>Note for your own record</span><input name="note" value="${options.note ?? ""}"></label>`
        }
        <p class="hint">${options.mails ? "The signer gets an email with their link." : "No mail service is set, so nothing is emailed. You get the link to share yourself."}</p>
        ${signedCopyHint(options)}
        <p><button name="send" value="1">${revise ? (revise.change ? "Send change order" : "Send revision") : "Send"}</button></p>
      </section>
    </form>`;
}

export function businessDoc(options: {
  personalPdf?: boolean;
  signedFor?: string;
  copies?: Html;
  canAddWork?: boolean;
  draft: Pick<Doc, "title" | "from" | "to" | "signers" | "currency" | "cc" | "expiresAt" | "form">;
  state: DocState;
  link: string;
  /** The signed price, or the price being reviewed before signing. */
  amount: string;
  /** Separate from the binding price until the last signature. */
  proposedTotal?: string;
  /** The currency in force, including during a proposed change. */
  currency: string;
  /** The signed total, when the document is signed and has priced lines. */
  signedTotal?: number;
  /** The signed total as a renewal or an early end has moved it. */
  agreedTotal?: number;
  expired?: boolean;
  lines: LogLine[];
  check: LogCheck;
  mails: boolean;
  failed?: Doc["signers"];
  /** The mail service took those emails and then couldn't deliver them. */
  bounced?: boolean;
  waitToRemind?: boolean;
  reminders?: Reminders;
  /** Payment reminders, while the signed agreement has something left to pay. */
  payReminders?: { on: boolean; next?: string; failed?: boolean; exhausted?: boolean; paused?: boolean; enabled?: boolean };
  /** The withdraw form was sent back: what they had typed. */
  withdrawing?: { note: string };
  /** What the signer asked to change. */
  asks?: Html;
  /** Where the signed schedule stands. */
  due?: Obligations;
  checkout?: CheckoutView;
  ok?: string;
  error?: string;
  /** Where YesDoc's plain read of the revision in force is served. */
  plainRead?: string;
  /** The agreement itself, drawn. */
  agreement?: Html;
}): Html {
  const { draft, state, lines, check, currency } = options;
  const currencyMismatch = currency !== draft.currency;
  const { unbilledCents } = billingLimits(state, options.agreedTotal ?? options.signedTotal);
  const id = state.docId;
  const route = signingOrder(draft.signers);
  const signers = inList(route.groups.flat().map(one => one.name));
  // Single-signer records keep the typed name only on the final log line.
  const signedNames = inList(lines.filter(line => (line.kind === "signature" || line.kind === "signed") && line.data.n === state.signed?.n)
    .map(line => line.data.typedName).filter(name => typeof name === "string"));
  const hasOrder = route.groups.length > 1;
  const { withdrawn } = state;
  const signedSoFar = (state.version?.signatures ?? []).map((one) => draft.signers.find((s) => s.id === one.signer)?.name ?? one.signer);
  const doneIds = new Set(state.status === "signed" ? draft.signers.map((one) => one.id) : (state.version?.signatures ?? []).map((one) => one.signer));
  const pendingDecision = state.asks.some((a) => a.signerId && !a.answered);
  const nextSigners = state.status === "signed" || withdrawn ? []
    : toChase(draft.signers, state);
  const reminderTargets = options.failed?.length ? options.failed : nextSigners;
  const copyFor = (name: string, link: string, kind: "link" | "sms") => {
    const first = name.trim().split(/\s+/)[0] || name;
    const message = kind === "sms";
    const text = message ? `Hi ${first}, please review and sign "${draft.title}": ${link}` : link;
    const label = message ? "Copy SMS" : html`Copy ${first}'s link`;
    return html`<span class="sms-copy-wrap">
      <textarea hidden readonly rows="6" aria-label="${message ? "Text message" : "Signing link"} for ${name}" data-copy-text>${text}</textarea>
      <button type="button" class="${draft.signers.length > 1 ? "link route-copy" : "quiet small"}" data-copy-button aria-live="polite"
        aria-label="${message ? `Copy SMS for ${name}` : html`${label} (${name})`}">${label}</button>
    </span>`;
  };
  // The agreement leads: one slim bar above it (where you are, where it stands, what to do), everything else beside or below it.
  const inProgress = state.status === "frozen" && signedSoFar.length > 0;
  const notes = state.change && state.signed
    ? notice("info", inProgress
      ? `Change order ${state.change.k}. ${options.proposedTotal ? `Proposed total ${options.proposedTotal}. ` : ""}Version ${state.signed.n} stands until everyone signs.`
      : `Change order ${state.change.k} is waiting for the signer. Version ${state.signed.n} stands until they sign it.`)
    : "";
  return html`<header class="doc-bar">
      <p class="crumb"><a class="back" href="/business">${backArrow} Agreements</a><span class="crumb-title">${draft.title}</span></p>
      <div class="actions">
        ${pill(state.status, Boolean(state.change), options.expired, pendingDecision, Boolean(declinedAsk(state)))}
        ${state.signed ? html`<a class="button quiet small" href="/d/${id}/signed/${state.signed.n}.pdf">Sealed PDF</a><a class="button quiet small" href="/business/d/${id}/records.zip" download>Download job records</a>` : ""}
        ${(state.status === "frozen" || withdrawn) && state.version?.signatures.length ? html`<a class="button quiet small" href="/d/${id}/v/${state.version.n}.pdf?download=1">In-progress PDF</a>` : ""}
        ${draft.form && !options.personalPdf && !withdrawn ? html`<a class="button quiet small" href="/business/upload?from=${id}">Use for a new client</a>` : ""}
        ${state.change ? html`<form method="post" action="/business/d/${id}/withdraw"><input type="hidden" name="changeHead" value="${state.head.hash}"><button class="quiet small">Withdraw the change</button></form>` : ""}
        ${withdrawn ? html`<form method="post" action="/business/build"><input type="hidden" name="from" value="${id}"><button class="small">Start a new one from this</button></form>` :
          options.canAddWork && !options.expired ? html`<a class="button small" href="/business/d/${id}/extra">Propose a change</a>` :
          html`<form method="post" action="/business/build"><input type="hidden" name="from" value="${id}"><button class="small">${state.status !== "signed" ? (state.change ? "Revise the change" : "Revise") : "Propose a change"}</button></form>`}
      </div>
    </header>
    <h1 class="visually-hidden">${draft.title}</h1>
    ${currencyMismatch ? notice("error", `This change cannot be signed. Revise it in ${currency} or withdraw it and use a separate agreement. Payments still use ${currency}.`) : ""}
    ${options.error || options.ok ? html`<div id="delivery-status">${notice("ok", options.ok)}${notice("error", options.error)}</div>` : ""}
    <div class="doc-grid">
      <div class="doc-main">
        ${schedulePanel(state, draft.signers, true)}
        ${pendingDecision ? options.asks : ""}
        ${options.agreement ? html`<section class="the-agreement" aria-label="${state.signed ? `The agreement as signed, version ${state.signed.n}` : inProgress ? "The version being signed" : "The agreement as it starts"}">${options.agreement}</section>` : ""}
        ${pendingDecision ? "" : options.asks}
        ${obligationsList(state, options.due, currency, { business: true, from: draft.from.name, canInvoiceCents: unbilledCents, signedTotal: options.signedTotal, checkout: options.checkout })}
        ${
          // With payment lines in the schedule, the agreement is the invoice: money is recorded on its lines.
          state.signed && (state.invoices.length || !options.due?.steps.some((step) => step.cents !== undefined))
            ? html`<section class="card" id="billing">
                <h2>Invoices and payments</h2>
                ${
                  state.invoices.length
                    ? billing(state, currency, { business: true, signedTotal: options.signedTotal, agreedTotal: options.agreedTotal })
                    : html`<p class="hint">Nothing is invoiced yet. An invoice goes out on the same link, as its own sealed PDF. The signed agreement is not touched.</p>`
                }
                ${
                  unbilledCents === 0
                    ? html`<p class="hint">The signed total is covered by invoices or payments. To bill more, propose a change.</p>`
                    : html`<form class="bill-new" method="post" action="/business/d/${id}/invoice">
                        <h3>Send an invoice</h3>
                        <details class="hint"><summary>Invoicing construction work in Alberta?</summary>
                          <p>Check the <a href="https://www.alberta.ca/prompt-payment-rules-for-construction-industry" rel="noopener noreferrer" target="_blank">proper invoice requirements</a> before sending. Use a reviewed construction invoice where needed. This standard invoice does not add the required statement of intent.</p>
                        </details>
                        <div class="bill-fields">
                          <label class="field"><span>Amount (${currency})</span><input name="amount" inputmode="decimal" required value="${unbilledCents !== undefined ? dollars(unbilledCents) : ""}"></label>
                          <label class="field"><span>Due (optional)</span><input name="due" type="date"></label>
                        </div>
                        <label class="field"><span>Work, dates and payment terms (optional)</span><input name="note" maxlength="500" placeholder="Interior painting, May 3–5. Due in 14 days."></label>
                        <p class="hint">${unbilledCents !== undefined ? `Up to ${money(unbilledCents, currency)} is still available to invoice. ` : ""}${options.mails ? "The client is emailed that there is an invoice. " : ""}You record the payment here when it arrives; no money moves through this page.</p>
                        <input type="hidden" name="billingHead" value="${state.head.hash}">
                        <button>Send the invoice</button>
                      </form>`
                }
              </section>`
            : ""
        }
        ${options.plainRead ? plainReadSlot(options.plainRead, "sender") : ""}
      </div>

      <aside class="doc-rail">
        <section class="card sum-card">
          <p class="sum-label">${state.signed ? "Signed for" : "For"} ${options.signedFor ?? draft.to.name}${state.signed ? `, version ${state.signed.n}` : state.rev > 1 ? `, revision ${state.rev}` : ""}</p>
          <p class="sum-amount">${options.amount}</p>
          <div class="deal-meta">
            ${inProgress ? html`<span class="deal-meta-pill">${state.change ? "Change · " : ""}${signedSoFar.length} of ${draft.signers.length} signed</span>` : ""}
            ${
              draft.expiresAt && state.status !== "signed" && !withdrawn
                ? options.expired
                  ? html`<span class="deal-meta-pill expired">Expired ${when(draft.expiresAt)}</span>`
                  : html`<span class="deal-meta-pill">Expires ${when(draft.expiresAt)}</span>`
                : ""
            }
          </div>
        </section>
        ${notes}
        ${withdrawn ? html`<section class="card" id="delivery">
          <h2>Withdrawn</h2>
          <p>You withdrew this agreement ${when(withdrawn.at)}. The link no longer shows it and nobody can sign it.</p>
          ${withdrawn.note ? html`<blockquote>${paragraphs(withdrawn.note)}</blockquote>` : ""}
          ${signedSoFar.length ? html`<p class="hint">${inList(signedSoFar)} had signed. Not everyone did, so it was never completed.</p>` : ""}
        </section>` : html`<section class="card link-card" id="delivery">
          <h2>${draft.signers.length > 1 ? "The signers' link" : "The signer's link"}</h2>
          <div class="link-box"><input class="copy" readonly value="${options.link}" aria-label="Link for ${signers}" data-copy-text><button type="button" class="quiet small" data-copy-button>Copy</button></div>
          ${state.status === "signed" ? html`<p class="hint">${signedNames ? `Signed by ${signedNames}.` : "Signed."} Anyone with this link can see the agreement and payment updates.</p>` : html`<p class="hint">Anyone with the link can read the agreement.${draft.signers.length === 1 ? ` For ${draft.signers[0]!.name} (${draft.signers[0]!.email}) to sign.` : ""}</p>`}
          ${
            hasOrder || draft.signers.length > 1
              ? html`<ul class="signer-route">${route.groups.flat().map((one) => {
                  const isDone = doneIds.has(one.id);
                  const isUp = !options.expired && !currencyMismatch && nextSigners.includes(one);
                  const statusLabel = isDone ? "Signed" : options.expired ? "Expired" : currencyMismatch ? "On hold"
                    : pendingSignerAsk(state, one.id) ? (pendingSignerAsk(state, one.id)!.declines ? "Declined" : "Needs a reply") : declinedAsk(state) ? "On hold" : isUp ? "Up next" : `Waiting for step ${Math.min(...stillToSign(draft.signers, state.version).map(route.step))}`;
                  const personalLink = `${options.link}?as=${encodeURIComponent(one.id)}`;
                  return html`<li>
                    <div class="route-row"><span>${hasOrder ? html`<span class="step-tag">Step ${route.step(one)}</span>` : ""}${one.name}</span><span class="route-status${isDone ? " done" : isUp ? " up" : ""}">${statusLabel}</span></div>
                    <span class="route-email">${one.email}</span>
                    ${
                      !isDone && !options.expired && !currencyMismatch
                        ? html`<div class="route-actions">
                            ${copyFor(one.name, personalLink, "link")}
                            ${isUp ? copyFor(one.name, personalLink, "sms") : ""}
                          </div>`
                        : ""
                    }
                  </li>`;
                })}</ul>`
              : ""
          }
          ${
            draft.cc?.length
              ? html`<p class="hint">The completed PDF and live link also go to ${draft.cc.map((one) => (one.name ? `${one.name} (${one.email})` : one.email)).join(", ")}.</p>`
              : ""
          }
          ${options.failed?.length && state.status !== "signed" && !options.expired
            ? html`<p class="notice error">${options.bounced ? html`The email to ${inList(options.failed.map(s => s.name))} came back. Check the address, or copy the link and send it another way.` : html`Email delivery unconfirmed for ${options.failed.map(s => s.name).join(", ")}. Check the address and ask if it arrived before retrying.`}</p>` : ""}
          <div class="actions">
            <a class="button quiet small" href="/d/${id}" target="_blank" rel="noopener">Open as ${draft.signers.length > 1 ? "a signer" : "the signer"}</a>
            ${
              draft.signers.length === 1 && nextSigners[0] && !options.expired && !currencyMismatch
                ? copyFor(nextSigners[0].name, options.link, "sms")
                : ""
            }
            ${
              options.mails && !options.waitToRemind && reminderTargets.length > 0 && !options.expired && !currencyMismatch
                ? html`<form method="post" action="/business/d/${id}/send">
                  ${reminderTargets.map(s => html`<input type="hidden" name="signer" value="${s.id}">`)}
                  ${options.failed?.length
                    ? html`<button name="retry" value="${state.rev}" class="quiet small">Retry failed emails</button>`
                    : html`<button name="rev" value="${state.rev}" class="quiet small">Email reminder</button>`}</form>`
                : ""
            }
          </div>
          ${options.mails && state.status !== "signed" && !options.expired && !currencyMismatch
            ? html`<form class="remind-every" method="post" action="/business/d/${id}/reminders">
                <input type="hidden" name="rev" value="${state.rev}">
                <label for="remind-every">Signing reminders</label>
                <select id="remind-every" name="every">${[...new Set([0, 2, 3, 7, options.reminders?.every ?? 0])].sort((a, b) => a - b).map((days) =>
                  html`<option value="${days}" ${days === (options.reminders?.every ?? 0) ? html`selected` : ""}>${days === 7 ? "Every week" : days ? `Every ${days} days` : "Never"}</option>`)}</select>
                <button class="quiet small">Save</button>
                ${options.reminders ? html`<p class="hint">Next ${dayOf(options.reminders.dueAt)}, until it’s signed. ${options.reminders.left} left.</p>` : ""}
                ${state.rev > 1 ? html`<p class="hint">To ${inList(stillToSign(draft.signers, state.version).map(s => s.email))}</p>` : ""}
              </form>` : ""}
          ${options.payReminders ? html`<form class="remind-every" id="payment-reminders" method="post" action="/business/d/${id}/payment-reminders">
                <input type="hidden" name="rev" value="${state.rev}">
                ${options.payReminders.paused ? html`
                  <p class="hint">Payment reminders are paused while a recipient change is pending.</p>
                  ${options.payReminders.enabled ? html`<button name="on" value="0" class="quiet small">Turn off</button>` : ""}
                ` : html`
                <span>${options.payReminders.on ? "Payment reminders are on" : "Remind about payments"}</span>
                <button name="on" value="${options.payReminders.on ? "0" : "1"}" class="quiet small">Turn ${options.payReminders.on ? "off" : "on"}</button>
                <p class="hint">${options.payReminders.on
                  ? options.payReminders.next ? `Next ${dayOf(`${options.payReminders.next}T00:00:00Z`)}, unless you record the payment first.` : noPayDate(options.payReminders.exhausted)
                  : `Emails ${inList(draft.signers.map(s => s.email))} ${PAY_WHEN}.`}</p>
                ${options.payReminders.on && options.payReminders.failed ? html`<p class="notice error">The last payment reminder couldn’t be confirmed. Check with ${signers} directly.</p>` : ""}
                `}
              </form>` : ""}
          ${options.mails ? html`<p class="hint"><a class="delivery-help" href="/support#privacy-help">Sent to the wrong person?</a></p>` : ""}
          ${state.signed ? "" : html`<details class="withdraw" ${options.withdrawing ? html`open` : ""}>
            <summary>Withdraw agreement</summary>
            <form method="post" action="/business/d/${id}/withdraw">
              <input type="hidden" name="head" value="${state.head.hash}">
              <p class="hint">The link stops showing the agreement and nobody can sign it.${signedSoFar.length ? ` ${inList(signedSoFar)} already signed, but the agreement won’t be completed.` : ""} This can’t be undone.${options.mails ? ` ${draft.signers.length > 1 ? "Signers who were invited are" : `${signers} is`} emailed.` : ""}</p>
              <label class="field"><span>Reason, shown to ${draft.signers.length > 1 ? "the signers" : signers} (optional)</span><input name="note" maxlength="500" value="${options.withdrawing?.note ?? ""}"></label>
              <button class="quiet">Withdraw agreement</button>
            </form>
          </details>`}
        </section>`}

        ${options.copies}
        <section class="card">
          <h2>Where it has been</h2>
          ${strip(state.nodes, state.docId, state.invoices)}
          ${
            state.status === "frozen" && state.version
              ? html`<p class="hint">Review <a href="/d/${id}/v/${state.version.n}.pdf">version ${state.version.n}</a>. ${inProgress ? "Revising requires everyone to sign again." : "Revising replaces this version."}</p>`
              : ""
          }
          ${state.signed ? html`<p class="hint">Sealed file <code class="hash">${state.signed.sealed}</code></p>` : ""}
          <p class="hint"><a href="/d/${id}/record">The record</a>: every step and who took it, what each revision changed, and what was signed. Your client and their agent see the same.</p>
          <details class="log-details">
            <summary>The full log</summary>
            <p class="hint">Every step is a line, and each line's hash covers the one before. It holds email and network addresses: keep it to yourself.</p>
            ${
              check.ok
                ? html`<p class="notice ok">The chain holds: ${check.length} ${check.length === 1 ? "line" : "lines"}, head <code class="hash">${check.head}</code></p>`
                : html`<p class="notice error">The chain is broken at line ${check.seq}: ${check.problem}</p>`
            }
            <table class="log">
              <thead><tr><th>#</th><th>When</th><th>What happened</th></tr></thead>
              <tbody>
                ${lines.map((line) => html`<tr><td>${line.seq}</td><td>${when(line.at)}</td><td>${describe(line, currency, state.invoices)}${byLine(line, draft)}</td></tr>`)}
              </tbody>
            </table>
          </details>
        </section>
      </aside>
    </div>`;
}

const backArrow = html`<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M12 5 7 10l5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** The agreement itself on the business's page: as it starts, or as it was signed. */
export function businessAgreement(
  doc: Doc,
  o: { shown?: ShownDoc; withdrawn?: boolean; frozen?: FrozenDoc; formHref?: string; signed?: boolean; signedIds?: string[]; due?: Obligations },
): Html {
  const form = o.frozen?.form ?? doc.form;
  const signers = o.frozen?.signers ?? doc.signers;
  const formHtml =
    form && o.formHref
      ? formBlock({ form, signers, href: o.formHref, who: "business", signed: o.signed, signedIds: o.signedIds })
      : html``;
  if (o.frozen) return html`<article class="paper agreement">${docHeader(o.frozen, "")}${formHtml}${settled(o.frozen, undefined, [], o.due ? { due: o.due, from: o.frozen.from.name } : undefined)}</article>`;
  return o.shown ? preview(doc, o.shown, formHtml, o.withdrawn) : html``;
}

// The signer's side.

/** An uploaded form shown on the page: the pages themselves, with each signer's places marked (or stamped, once signed). */
export function formBlock(o: {
  form: NonNullable<Doc["form"]>;
  personalTitle?: string;
  signers: Doc["signers"];
  href: string;
  who?: "reader" | "business";
  signed?: boolean;
  readOnly?: boolean;
  signedIds?: string[];
  activeSigner?: string;
  /** Where the agreement counts its days, so the date shown before signing is the one the signed PDF will print. */
  timeZone?: string;
}): Html {
  const pages = [...new Set(o.form.places.map((place) => place.page))].sort((a, b) => a - b);
  const count = (id: string) => o.form.places.filter((place) => place.signer === id).length;
  const doneSet = new Set(o.signedIds ?? []);
  const signerMeta = new Map(o.signers.map((s, i) => [s.id, { name: s.name, colorIdx: i % 6 }]));
  const guidePlaces = o.signed || o.readOnly
    ? []
    : o.form.places
        .map((p, idx) => ({ p, idx }))
        .filter(({ p }) => !doneSet.has(p.signer))
        .sort((a, b) => a.p.page - b.p.page || b.p.y - a.p.y || a.p.x - b.p.x)
        .map(({ p, idx }) => ({
          key: placeKey(p, idx),
          signer: p.signer,
          name: signerMeta.get(p.signer)?.name ?? p.signer,
          colorIdx: signerMeta.get(p.signer)?.colorIdx ?? 0,
          kind: p.kind,
          ...(p.label ? { label: p.label } : {}),
          ...(p.required ? { required: true } : {}),
          page: p.page,
          x: p.x,
          y: p.y,
          w: p.w,
          h: p.h,
        }));
  return html`<section class="form-block" id="form">
    <h2>${o.personalTitle ?? (o.form.signedOnPaper ? "The signed agreement" : o.signed ? "The signed form" : o.readOnly ? "The form" : o.who === "business" ? "The form they sign" : "The form you sign")}</h2>
    ${!o.personalTitle && o.form.name ? html`<p><strong>${o.form.name}</strong></p>` : ""}
    ${o.form.signedOnPaper
      ? html`<p>Signed in ink, in person. The certificate follows the signed pages.</p>`
      : o.signed
        ? html`<p>The signing certificate follows the signed pages.</p>`
        : ""}
    ${
      o.signed
        ? ""
        : html`<ul class="form-places">${o.signers.map(
            (signer, i) =>
              html`<li><span class="signer-dot c${i % 6}" aria-hidden="true"></span>${signer.name}: ${count(signer.id)} ${count(signer.id) === 1 ? "place" : "places"}${doneSet.has(signer.id) ? html` <span class="signer-done">signed</span>` : ""}</li>`,
          )}</ul>`
    }
    <div class="form-pages" role="region" aria-label="PDF pages" tabindex="0" data-form="${o.href}" data-mark-pages="${pages.join(",")}"${o.signed ? html` data-signed="1"` : ""}${guidePlaces.length && o.who !== "business" ? html` data-places="${JSON.stringify(guidePlaces)}"` : ""}${o.activeSigner ? html` data-active-signer="${o.activeSigner}"` : ""}${o.timeZone ? html` data-time-zone="${o.timeZone}"` : ""}><noscript><p><a href="${o.href}">Open the form</a> to read it.</p></noscript></div>
    <p><a class="button quiet" href="${o.href}" target="_blank" rel="noopener">${o.signed ? "Open the sealed PDF" : "Open the form (PDF)"}</a></p>
    ${o.who === "business" || o.signed || o.readOnly ? "" : html`<p class="hint">You sign the PDF. The sender’s summary is below.</p>`}
  </section>`;
}

function asideLinks(o: { notes: boolean; assistant: boolean; plainRead: boolean }): Html {
  if (!o.assistant && !o.plainRead) return html``;
  return html`<p class="aside-links">${o.assistant ? html`<a href="#assistant">${o.notes ? "Private notes" : "Private review link"}</a>` : ""}
    ${o.plainRead ? html`<a href="#plain-read">Summary</a>` : ""}</p>`;
}

/** Asking about the agreement from its page: the sender (they see it) or the reader's own agent (private). */
export type PageAgent = {
  /** Who sent it: asking them is shared with them, and needs no AI. */
  sender: string;
  /** What the reader asked the sender about each part, and the answer once there is one: shown beside that part. */
  toSender?: { at: string; text: string; answer?: string }[];
  /** Where a question is posted. */
  action: string;
  /** The agreement's own link, for a question the reader takes to a chat. */
  link: string;
  /** No agent connected (or nobody signed in): where to connect one. */
  connect?: string;
  chatGPTListing?: boolean;
  me?: {
    /** What to call the reader's AI: "Claude", or "AI" when several are connected. */
    name: string;
    marks: AgentMark[];
    asks: PrivateAsk[];
  };
};

/** A question the reader asked their own AI. `at` is the clause it is about; without one, the whole agreement. */
export type PrivateAsk = { id: string; at?: string; label?: string; text: string; askedAt: string; answer?: { text: string; by?: string; at: string } };

/** Keep chat links and private questions outside the signing form and its sticky controls. */
function aiControl(agent: PageAgent, open: { chatgpt: string; claude: string }, docId: string, hasNotes: boolean): Html {
  const count = agent.me?.asks.length ?? 0;
  return html`<div class="review-chats" role="group" aria-label="Review with AI">
      <span>Review with</span>
      <a href="${open.chatgpt}" target="_blank" rel="noopener noreferrer" aria-label="Open agreement link in ChatGPT">${agentMark("chatgpt", 16)}ChatGPT</a>
      <a href="${open.claude}" target="_blank" rel="noopener noreferrer" aria-label="Open agreement link in Claude">${agentMark("claude", 16)}Claude</a>
      ${agent.connect || !hasNotes ? html`<details class="review-more">
        <summary aria-label="More review options">•••</summary>
        <div>
          ${agent.connect && agent.chatGPTListing ? chatGPTLink("Get YesDoc for ChatGPT") : ""}
          ${agent.connect ? html`<a href="${agent.connect}">${agent.chatGPTListing ? "Other assistants" : "Connect an assistant"}</a>` : ""}
          ${hasNotes ? "" : html`<form method="post" action="/d/${docId}/notes/start"><button class="link">Get a private link</button></form>`}
        </div>
      </details>` : ""}
    </div>
    ${agent.me ? html`<button type="button" class="ask-all" data-ask="" data-clause="The whole agreement" aria-haspopup="dialog">Private questions<span data-ask-count ${count ? "" : html`hidden`}>${count}</span></button>` : ""}`;
}

/** The place to ask about one clause: a small icon in the sheet's margin, filled in once it holds an answer. */
function askIcon(agent: PageAgent, clause: Clause): Html {
  const here = agent.me?.asks.filter((ask) => ask.at === clause.at) ?? [];
  const state = here.some((ask) => ask.answer) ? "answered" : "";
  return html`<button type="button" class="ask-dot" data-ask="${clause.at}" data-clause="${clause.label}" data-state="${state}" aria-haspopup="dialog" aria-label="Ask privately about ${clause.label}"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M20 11.4c0 3.9-3.6 7-8 7-1 0-2-.2-2.9-.5l-4.5 1.6 1.3-3.5C4.7 14.8 4 13.2 4 11.4c0-3.9 3.6-7 8-7s8 3.1 8 7Z"/></svg></button>`;
}

/** The one private question field on the page. ask.js opens it at a clause; it stays outside the signing form.
 * Asking opens the reader's AI with the question written out. A connected one can put its answer back at the clause. */
function askPanel(agent: PageAgent, rev: number): Html {
  const { me } = agent;
  const chats = [
    { mark: "chatgpt", name: "ChatGPT", at: "https://chatgpt.com/?q=" },
    { mark: "claude", name: "Claude", at: "https://claude.ai/new?q=" },
  ] as const;
  const connected = chats.filter((chat) => me?.marks.includes(chat.mark));
  // One that opens no chat from a link is handed the question to paste.
  const other = Boolean(me) && me!.marks.some((mark) => !chats.some((chat) => chat.mark === mark));
  const shown = connected.length || other ? connected : chats;
  return html`<section class="ask-panel" id="ask-panel" popover role="dialog" aria-label="Private question" data-link="${agent.link}">
    <header><p data-ask-about></p><button type="button" class="ask-close" data-ask-close aria-label="Close">×</button></header>
    ${me ? html`<div class="ai-threads" data-ask-threads data-rev="${rev}" data-save="${agent.action}" aria-live="polite">${privateThreads(me.asks)}</div>` : ""}
    <div class="ai-compose">
      <textarea rows="3" maxlength="400" placeholder="Ask privately…" aria-label="Private question"></textarea>
      <div class="ask-go">
        ${shown.map((chat) => html`<a data-ask-open="${chat.at}" href="${chat.at}" target="_blank" rel="noopener noreferrer">${agentMark(chat.mark, 15)}Ask ${chat.name}</a>`)}
        ${other ? html`<button type="button" class="quiet" data-ask-copy>Copy for ${me!.marks.length === 1 ? me!.name : "your other AI"}</button>` : ""}
      </div>
      ${me ? html`<small role="status" data-ask-status hidden></small>` : ""}
      ${agent.connect ? html`<a class="ask-connect" href="${agent.connect}">Connect your AI to keep its answers here</a>` : ""}
    </div>
  </section>`;
}

/** Shared questions stay beside the clause they refer to. */
function askHere(agent: PageAgent, partId: string): Html {
  const shared = agent.toSender?.filter((ask) => ask.at === partId) ?? [];
  return html`${
    shared.length
      ? html`<div class="ai-threads at-part">${shared.map(
          (ask) => html`<div class="ai-thread to-sender">
            <p class="ai-q"><span class="ai-who">You asked ${agent.sender}</span></p>
            <p class="ai-q-text">${ask.text}</p>
            ${ask.answer ? html`<div class="ai-a"><p class="ai-who">${agent.sender}</p><p>${ask.answer}</p></div>` : html`<p class="ai-wait">Waiting for ${agent.sender}</p>`}
          </div>`,
        )}</div>`
      : ""
  }`;
}

/** Every private question, newest first. The page shows those about the clause that is open. */
export function privateThreads(asks: PrivateAsk[]): Html {
  return html`${[...asks].reverse().map((ask) => html`<div class="ai-thread" id="q-${ask.id}" data-about="${ask.at ?? ""}">
    ${ask.label ? html`<p class="ai-who" data-thread-about>${ask.label}</p>` : ""}
    <p class="ai-q-text">${ask.text}</p>
    ${ask.answer
      ? html`<div class="ai-a"><p class="ai-who">${ask.answer.by || "Reply"}</p><p>${ask.answer.text}</p></div>`
      : html`<i data-waiting hidden></i>`}
  </div>`)}`;
}

/** A moment, said in the reader's own time once the page's script runs; UTC until then. */
function localWhen(iso: string): Html {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return html`${iso}`;
  return html`<time datetime="${iso}" data-local>${date.toLocaleString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })} UTC</time>`;
}

/** Words worked out elsewhere, with each day in them written the same way. */
export const datesOut = (words: string) => words.replace(/\b\d{4}-\d\d-\d\d\b/g, longDate);

/** "2026-12-05" as people write it: Dec 5, 2026. Anything else stays as written. */
export function longDate(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m[2]) - 1];
  return month ? `${month} ${Number(m[3])}, ${m[1]}` : date;
}

function docHeader(doc: Pick<Doc, "title" | "from" | "to" | "date">, sub: string, until?: string, subtitle?: Html): Html {
  // A draft not yet told who it is from or for says nothing there, rather than a placeholder.
  const known = (name: string) => (name && name !== "…" ? name : "");
  const from = known(doc.from.name);
  const to = known(doc.to.name);
  // The letterhead is the sender's: their name (or their logo, when the agreement wears their brand), and where the agreement stands.
  // Under the title, one line in words: who it is for, from whom, and when.
  const parties = [to ? html`Prepared for <b>${to}</b>` : "", from ? html`${to ? " by " : "From "}<b>${from}</b>` : ""];
  return html`<header class="doc-head">
    <div class="letterhead">${from ? html`<p class="from">${from}</p>` : html`<span></span>`}${sub ? html`<p class="doc-state">${sub.charAt(0).toUpperCase() + sub.slice(1)}${until ? html`, open until ${when(until)}` : ""}</p>` : ""}</div>
    <h1>${doc.title}</h1>
    <p class="sub">${subtitle ?? html`${parties}${doc.date ? html`${to || from ? ", " : ""}${longDate(doc.date)}` : ""}`}</p>
  </header>`;
}

const hasLines = (doc: { parts: { kind: string }[] }) => doc.parts.some((part) => part.kind === "lines");

/** Both the empty dashboard and New agreement begin with the sender's words. */
export function buildStart(o: BuildOptions): Html {
  const example = "Replace 80 feet of fence for $4,800 CAD, with 25% due at signing.";
  const ai = o.studio || o.mcpUrl;
  return html`<section class="build-start">
    <h1>${ai ? "What’s the job?" : "Start an agreement."}</h1>
    <p class="sub">${ai ? "Describe the work and the price. YesDoc drafts an agreement you can review and send as one link." : "Review your draft, then send one link for your client to sign."}</p>
    ${o.studio ? html`<form class="start-prompt" action="/business/build" method="post">
      <label for="first-job" class="visually-hidden">Describe the job</label>
      <textarea id="first-job" rows="3" name="firstMessage" maxlength="4000" placeholder="${example}" required></textarea>
      <div><a href="/privacy#ai" target="_blank" rel="noopener">How AI uses your text</a>
        <button>Draft with AI <span aria-hidden="true">→</span></button></div>
    </form>` : ""}
    ${o.mcpUrl ? html`<details class="build-connect" id="your-ai">
      <summary><span aria-hidden="true">${agentMark("claude", 20)}${agentMark("chatgpt", 20)}</span>${o.selfServe ? "Draft in Claude or ChatGPT" : "Use your AI assistant"}</summary>
      <div>
        <p>In a chat with YesDoc connected, type or dictate something like this.</p>
        <div class="start-example"><span data-copy-text>Use YesDoc to draft a quote for Chris. ${example} Show me the draft before sending.</span><button type="button" class="quiet small" data-copy-button>Copy prompt</button></div>
        ${o.chatGPTListing ? html`<p>${chatGPTLink("Open in ChatGPT", "button launch-chatgpt")} <a href="/connect">Other assistants</a></p>`
          : o.selfServe ? html`<p><a class="button" href="/connect">Connect your AI</a></p>` :
          html`<div class="connect-address"><code data-copy-text>${o.mcpUrl}</code><button type="button" class="quiet small" data-copy-button>Copy address</button></div>`}
        <p class="hint">Connect only an assistant you trust. It can read and send agreements and record payments. ${o.selfServe ? html`<a href="/business/account#ai">Manage access</a>` : ""}</p>
      </div>
    </details>` : ""}
    ${o.usuals?.length ? html`<div class="usual-starts"><p class="usual-label">Your usual</p>${usualChips(o.usuals)}</div>` : ""}
    <div class="start-other">
      ${!o.studio ? html`<a href="/business/new?form=1">Write a proposal</a>` : ""}
      <a href="/business/trades">Fill in a quote</a>
      <a href="/business/upload">Upload a PDF</a>
      <form method="post" action="/business/build">
        <input type="hidden" name="sample" value="1"><button class="link">Open the sample</button>
      </form>
    </div>
  </section>`;
}

/** A usual, as the business side lists it. */
export type UsualRow = { key: string; name: string; count: number; lastTo: string; learned: string[]; outline: string[]; tweaked: boolean; /** Signed on this uploaded form. */ form?: string };

/** One button per usual: a new draft starts from it at once. */
export function usualChips(usuals: UsualRow[]): Html {
  return html`<ul class="usual-chips">${usuals.map(
    (one) => html`<li><form method="post" action="/business/build"><input type="hidden" name="usual" value="${one.key}"><button class="usual-chip" title="Start a new one from your usual">${one.name}<span class="count">${one.count}</span></button></form></li>`,
  )}</ul>`;
}

/** What YesDoc learned the business sends again and again, to start from, rename, change or forget. */
export function usualPage(o: { usuals: UsualRow[]; forgot?: { key: string; name: string } }): Html {
  return html`<header class="page-head">
      <div>
        <h1>Your usual</h1>
        <p class="sub">${o.usuals.length ? "What you send again and again. Each new one starts from here, and picks up the changes you keep making." : "Send two agreements that read alike and they become one of your usuals. The next one starts from it, with only the new details to fill in."}</p>
      </div>
    </header>
    ${
      o.forgot
        ? html`<form method="post" action="/business/usual" class="usual-undo"><input type="hidden" name="key" value="${o.forgot.key}"><input type="hidden" name="do" value="keep"><span>Forgot "${o.forgot.name}".</span> <button class="link">Undo</button></form>`
        : ""
    }
    ${
      o.usuals.length
        ? html`<ul class="usual-list">${o.usuals.map(
            (one) => html`<li class="usual-card">
              <form method="post" action="/business/usual" class="usual-name">
                <input type="hidden" name="key" value="${one.key}"><input type="hidden" name="do" value="rename">
                <label class="visually-hidden" for="name-${one.key}">Name</label>
                <input id="name-${one.key}" name="name" value="${one.name}" maxlength="80" required>
                <button class="small">Rename</button>
              </form>
              <p class="usual-meta">Sent ${one.count === 1 ? "once" : `${one.count} times`}${one.lastTo ? html`, last for ${one.lastTo}` : ""}${one.tweaked ? " · changed by you" : ""}</p>
              ${one.form ? html`<p class="usual-outline">Signed on your form <strong>${one.form}</strong>, where it was signed before.</p>` : one.outline.length ? html`<p class="usual-outline">${one.outline.join(" · ")}</p>` : ""}
              ${one.learned.length ? html`<ul class="usual-learned">${one.learned.map((line) => html`<li>${line}</li>`)}</ul>` : ""}
              <div class="usual-do">
                <form method="post" action="/business/build"><input type="hidden" name="usual" value="${one.key}"><button class="small">Start one</button></form>
                ${one.form ? "" : html`<form method="post" action="/business/usual"><input type="hidden" name="key" value="${one.key}"><input type="hidden" name="do" value="change"><button class="small quiet">Change it</button></form>`}
                <form method="post" action="/business/usual"><input type="hidden" name="key" value="${one.key}"><input type="hidden" name="do" value="forget"><button class="link usual-forget">Forget</button></form>
              </div>
            </li>`,
          )}</ul>`
        : html`<p class="rows-none">Nothing yet.</p>`
    }`;
}

/** Starting a usual that is signed on an uploaded form: the form and its places are kept, so only the people are left to say. */
export function formUsualPage(o: { key: string; name: string; form: string; signers: string[]; count: number; error?: string; given: Record<string, string> }): Html {
  const said = (name: string) => o.given[name] ?? "";
  const role = (id: string) => id.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());
  return html`<header class="page-head">
      <div>
        <h1>${o.name}</h1>
        <p class="sub">On your form <strong>${o.form}</strong>, signed where it was the last ${o.count === 1 ? "time" : `${o.count} times`}. Say who it's for and who signs.</p>
      </div>
    </header>
    ${notice("error", o.error ?? null)}
    <form method="post" action="/business/usual" class="card usual-send">
      <input type="hidden" name="key" value="${o.key}"><input type="hidden" name="do" value="send">
      <label>Who it's for<input name="to" value="${said("to")}" maxlength="200" required autocomplete="off"></label>
      ${o.signers.map(
        (id) => html`<fieldset class="usual-signer"><legend>${o.signers.length > 1 ? role(id) : "Who signs"}</legend>
          <label>Name<input name="name-${id}" value="${said(`name-${id}`)}" maxlength="200" required autocomplete="off"></label>
          <label>Email<input type="email" name="email-${id}" value="${said(`email-${id}`)}" maxlength="200" required autocomplete="off"></label>
        </fieldset>`,
      )}
      <p><button>Review it</button></p>
    </form>`;
}

/** Ways to start, across the kinds of agreements people send. */
const STARTERS = [
  "Quote $3,200 for a fence with an optional $350 gate and 25% down.",
  "Offer a website refresh for $2,500, with two rounds of edits.",
  "Offer half-day or full-day wedding photos and an optional album.",
];

/** YesDoc's own chat beside a draft: the conversation on one side, the agreement on the other. */
export function buildPage(o: { id: string; retry?: string; title?: string; chat: { role: "person" | "assistant"; text: string }[]; on: boolean; error?: string; proposalId?: string; ready: boolean; left: number; settle: string[]; sketch?: boolean; revises?: { docId: string; title: string; signed: boolean; requestText?: string }; usual?: { key: string; name: string; tweak?: boolean }; usuals?: UsualRow[] }): Html {
  const what = o.revises ? (o.revises.signed ? "change order" : "revision") : "agreement";
  const said = o.chat.map((one) => html`<li class="msg ${one.role === "person" ? "mine" : "theirs"}"><p>${one.text}</p></li>`);
  const status = o.usual?.tweak
    ? html`<span class="studio-state ready" id="state">Your usual</span><a class="studio-go" href="/business/usual">Done</a>`
    : o.proposalId
    ? html`<a class="studio-go" href="/business/proposed/${o.proposalId}">Review and send</a>`
    : html`<details class="studio-state ${o.ready ? "ready" : ""}" id="state"><summary>${o.ready ? "Ready to review" : `${o.left} ${o.left === 1 ? "thing" : "things"} to settle`}</summary><ul>${o.settle.map((one) => html`<li>${one}</li>`)}</ul></details>
      <form method="post" action="/business/build/${o.id}/propose"><button class="studio-go" id="propose" ${o.ready ? "" : html`disabled`}>Review it</button></form>`;
  // Before anything is said, the agreement is sketched beside the chat as the person types.
  const sketch = o.on && o.sketch && !o.chat.length ? html` data-sketch="/business/build/${o.id}/sketch"` : "";
  // A first message that names one of their usuals starts from it: the page says so as they type.
  const asksUsual = o.on && !o.chat.length && !o.revises && !o.usual && Boolean(o.usuals?.length);
  const usualAt = asksUsual ? html` data-usual="/business/build/${o.id}/usual"` : "";
  const starting = o.on && !o.title && !o.chat.length && !o.revises && !o.usual;
  // When the assistant needs another detail, keep the question and reply
  // field together above the draft on phones.
  const chatFirst = starting || (o.on && o.chat.length > 0 && !o.ready) || o.retry;
  return html`<div class="studio${chatFirst ? " starting" : ""}" data-build="${o.id}"${sketch}${usualAt}>
    <section class="studio-chat" aria-label="Chat">
      <header class="studio-top">
        <a class="brand" href="/business" aria-label="YesDoc">YesDoc</a>
        <span class="studio-title" id="title">${o.title || "New agreement"}</span>
        ${o.revises ? html`<a class="studio-from" href="/business/d/${o.revises.docId}">The sent version</a>` : o.usual && !o.usual.tweak ? html`<a class="studio-from" href="/business/usual">From your usual</a>` : ""}
      </header>
      <div class="studio-said" id="scroll">
        ${requestContext(o.revises?.requestText)}
        ${
          o.chat.length
            ? ""
            : o.usual?.tweak
              ? html`<div class="studio-hello" id="hello">
                  <h1>Change your <mark>usual</mark></h1>
                  <p>On the right is "${o.usual.name}" as your next one starts. Change anything, here or on the page, and that's your usual from now on.</p>
                </div>`
            : o.usual
              ? html`<div class="studio-hello" id="hello">
                  <h1>Who's it <mark>for?</mark></h1>
                  <p>This is your usual "${o.usual.name}", with the parts, prices and terms you send. Say who it's for and anything that's different this time.</p>
                </div>`
            : o.revises
              ? html`<div class="studio-hello" id="hello">
                  <h1>What should <mark>change?</mark></h1>
                  <p>On the right is "${o.revises.title}" as your client has it now. Say what to change and watch it change. When you're done it goes out as a ${what}${o.revises.signed ? ": the signed version stands until your client signs the change" : " on the same link"}.</p>
                </div>`
              : o.title
                ? html`<div class="studio-hello" id="hello">
                    <h1>Make it <mark>yours</mark></h1>
                    <p>Ask for any change and watch it redraw on the right, or try the choices there yourself. When it's right, press Review it, then Send.${o.settle.includes("Add the signer's email address.") ? " Your client's email address isn't carried over, so give it again." : ""}</p>
                  </div>`
              : html`<div class="studio-hello" id="hello">
                <h1>What are we putting in writing?</h1>
                <p>Describe the work, the price and who it’s for. ${o.on ? html`AI helps write your draft. <a href="/privacy" target="_blank" rel="noopener">Privacy</a>` : ""} You can adjust the draft before you send it.</p>
                ${
                  o.on && !o.title && o.usuals?.length
                    ? html`<p class="starters-label">Your usual</p><ul class="starters">${o.usuals.map((one) => html`<li><button type="button" class="starter usual" data-fill="${one.name} for ">${one.name}<span class="count">sent ${one.count} times</span></button></li>`)}</ul>`
                    : o.on && !o.title
                      ? html`<p class="starters-label">Try an example</p><ul class="starters">${STARTERS.map((one) => html`<li><button type="button" class="starter">${one}</button></li>`)}</ul>`
                      : ""
                }
              </div>`
        }
        <ol class="msgs" id="said" aria-live="polite">${said}</ol>
        ${o.error ? html`<p class="msg-error" role="alert">${o.error}</p>` : ""}
      </div>
      ${
        o.on
          ? html`${asksUsual ? html`<p class="usual-hint" id="usual-hint" hidden>Starts from your usual <strong></strong><span class="usual-count"></span>. <button type="button" class="link">Start fresh</button></p>` : ""}<form class="composer" method="post" action="/business/build/${o.id}/say">
              <label class="visually-hidden" for="say-text">Message</label>
              <textarea id="say-text" name="text" rows="1" maxlength="4000" required placeholder="${starting ? "Describe the job" : o.ready ? "Ask for a change" : "Reply or add a detail"}">${o.retry ?? ""}</textarea>
              <button aria-label="Send"><svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M10 16V4M4.5 9.5 10 4l5.5 5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
            </form>
`
          : html`<p class="studio-notice">Drafting by chat is unavailable. You can still <a href="/business/new?form=1">write a proposal in a form</a>.</p>
            <details class="studio-notice"><summary>Admin setup</summary>Configure <code>AI_GATEWAY_API_KEY</code> to use chat.</details>`
      }
    </section>
    <section class="studio-doc" aria-label="The agreement">
      <div class="studio-window">
        <div class="studio-bar">
          <span class="studio-live"><span class="live-dot" aria-hidden="true"></span> Live</span>
          <a class="studio-address" href="/live/${o.id}" target="_blank" rel="noopener" title="Open on its own">/live/${o.id.slice(0, 8)}…</a>
          <span class="studio-spacer"></span>
          ${status}
        </div>
        <iframe src="/live/${o.id}?framed=1" title="The agreement, live"></iframe>
      </div>
    </section>
  </div>`;
}

/** Where a proposed draft stands for whoever has the page open: theirs to send now, sign in first, or already sent. */
export type DraftSend = { proposalId: string; to: string; mine: boolean; sentDocId?: string; sent?: boolean; kind?: "new" | "revise" | "change" };

/** A draft's dock: where the signer's page has its total and Sign, the draft has its total and Send. Nothing sits above the agreement. */
export function draftStatus(o: { id: string; rev: number; settle: string[]; warnings: string[]; proposalId?: string; framed?: boolean; send?: DraftSend; to?: string; total?: { cents: number; currency: string } }): Html {
  const left = o.settle.length;
  // Inside YesDoc's own chat the bar above says all this; the dock stays for draft.js to read.
  if (o.framed) return html`<section class="live-draft" data-draft="${o.id}" data-rev="${o.rev}" hidden></section>`;
  const to = o.send?.to ?? o.to;
  const say = (line: Html) => html`<div class="next-say"><p>${line}</p></div>`;
  const forWhom = to ? html`For <strong>${to}</strong>` : html``;
  const check = o.warnings.length && !o.send?.sent ? html`<details><summary><strong>Check before sending</strong></summary>${o.warnings.map((line) => html`<p>${line}</p>`)}</details>` : "";
  const body = o.send?.sentDocId
    ? html`${say(html`Sent to <strong>${o.send.to}</strong>.`)}<a class="button" href="/business/d/${o.send.sentDocId}">See where it stands</a>`
    : o.send?.sent
    ? say(html`Sent to <strong>${o.send.to}</strong>.`)
    : left
      ? say(html`<details><summary><strong>${left} ${left === 1 ? "thing" : "things"} to settle</strong> before it can go out</summary><ul>${o.settle.map((line) => html`<li>${line}</li>`)}</ul></details>`)
    : o.send?.mine
      ? html`${say(html`${forWhom}. <a href="/business/proposed/${o.send.proposalId}">Look it over first</a>${check}`)}
          <button form="draft-send">${o.send.kind === "change" ? "Send the change" : o.send.kind === "revise" ? "Send the revision" : "Send it"}</button>
          <form id="draft-send" method="post" action="/business/proposed/${o.send.proposalId}/send" hidden></form>`
      : o.proposalId
        ? html`${say(html`${forWhom}. You confirm your email with a code first.${check}`)}<a class="button" href="/business/proposed/${o.proposalId}">Send it</a>`
          : html`${say(html`${forWhom}${check}`)}<button form="draft-send">Send it</button><form id="draft-send" method="post" action="/live/${o.id}/propose" hidden></form>`;
  return html`<section class="next draft-next" aria-label="Send" data-draft="${o.id}" data-rev="${o.rev}" aria-live="polite">
    ${o.total ? html`<p class="next-total"><span>Total</span> <strong>${money(o.total.cents, o.total.currency)}</strong></p>` : ""}
    ${body}
  </section>`;
}

export type Shown = { shown: ShownDoc; answers: Answers; problems: Problem[]; todo: Problem[] };

/** A replacement signer may be seeing this agreement for the first time.
 * Keep the comparison in the same place when the answers are frozen. */
function changeReview(change: {
  id: string; k: number; since: number; from: string; notes: string[]; changes: (Change | string)[];
  currency: string; was?: number; proposed?: number; expired?: boolean; live?: boolean; paused?: boolean;
}): Html {
  const { id, k, since, currency, was, proposed, expired, live } = change;
  return html`<section class="agree-change" id="change" aria-label="Change order ${k}">
    <strong>Proposed by ${change.from}</strong>
    ${change.notes.map(note => html`<p>${note}</p>`)}
    ${change.changes.length ? html`<ul class="changes">${change.changes.map(c =>
      typeof c === "string" ? html`<li>${c}</li>` : html`<li class="${c.change}">${c.say}</li>`)}</ul>` : ""}
    ${was !== undefined || proposed !== undefined ? html`<dl class="amounts"${live ? html` id="change-total" data-live-output` : ""}>
      ${was !== undefined ? html`<div><dt>Signed total</dt><dd>${amountWithCurrency(was, currency)}</dd></div>` : ""}
      <div><dt>Proposed total</dt><dd>${proposed === undefined ? "No price listed" : amountWithCurrency(proposed, currency)}</dd></div>
    </dl>` : ""}
    <div class="agree-row">
      <p>${expired ? html`<strong>This change has expired.</strong> ` : ""}<a href="/d/${id}/signed/${since}.pdf">Version ${since}</a> stays in effect${expired ? "." : " until everyone signs."}</p>
      ${live && !expired && !change.paused ? html`<button formmethod="post" formaction="/d/${id}/freeze">Continue to sign</button>` : ""}
    </div>
  </section>`;
}

export function livePage(options: {
  doc: Doc;
  /** The zone days are counted in when the agreement names none. */
  timeZone?: string;
  state: DocState;
  view: Shown;
  /** What changed since the revision the reader last read, when there is one. */
  changed?: { from: number; to: number; changes: Change[]; notes: { rev: number; at: string; note: string }[]; returning: boolean };
  /** Who signed a version this one replaced, and has to sign again. */
  signAgain?: string[];
  /** A change order to the signed version, waiting for the reader. */
  order?: { k: number; since: number; changes: Change[]; notes: { rev: number; at: string; note: string }[]; wasTotalCents?: number; agreedTotal?: number };
  /** Where this document is served as data. */
  dataUrl?: string;
  /** Optional signer id from a direct ?as= link, preserved when advancing to #sign. */
  asSigner?: string;
  error?: string;
  info?: string;
  /** The reader tried to continue: what is still to answer is shown as wrong, not just as left to do. */
  pressed?: boolean;
  /** The reader's own assistant: what goes above the document, and its notes beside a part. Never the sender's. */
  assistant?: { panel?: Html; beside: (partId: string) => Html | undefined; mark?: (partId: string, drawn: Html) => Html; open?: { claude: string; chatgpt: string } };
  /** The request sits next to the signature action, including when it is paused. */
  asks?: Html;
  paused?: boolean;
  /** Opened by a signer whose turn comes later: who signs before them. */
  after?: { signers: Doc["signers"]; mails: boolean };
  /** A draft an assistant is building: answers try things out here, nothing is signed, and what the last edit changed is marked. */
  draft?: { action: string; lit: Change[]; rev: number; status: Html };
  /** True when the agreement's expiresAt deadline has passed. */
  expired?: boolean;
  /** Where YesDoc's plain read of this agreement is served, when this install writes them. */
  plainRead?: string;
  /** The reader's own agent: a way to connect one, or the one they connected, asked from right here. */
  agent?: PageAgent;
}): Html {
  const { doc, state, view, draft } = options;
  const { shown, answers } = view;
  const { after } = options;
  const turn = after && !options.expired && !options.paused ? html`<p class="next-turn" role="status"><strong>${inList(after.signers.map((one) => one.name))} ${after.signers.length === 1 ? "signs" : "sign"} first.</strong> ${after.mails ? "We’ll email you when it’s your turn." : "Then it’s your turn."}
    <span>${after.signers.map((one) => html`<a href="/d/${doc.id}?as=${encodeURIComponent(one.id)}">I’m ${one.name}</a> `)}</span></p>` : "";
  const currency = doc.currency;
  const { order } = options;
  // A change order is always set against the signed version, whatever the reader last saw.
  const changed = order ? undefined : options.changed;
  // A revision sent without a note is given one made of its changes. The list right below already says those.
  const listed = (changed?.changes ?? []).map((one) => one.say.replace(/\.$/, ""));
  const told = (changed?.notes ?? []).filter(({ note }) => {
    const rest = listed.reduce((text, say) => text.replace(say, ""), note);
    return /\p{L}/u.test(rest.replace(/, and \d+ more changes?/, ""));
  });
  const marks = new Map<string, "New" | "Changed">();
  for (const change of (order ?? changed)?.changes ?? draft?.lit ?? [])
    if (change.change !== "removed" && marks.get(change.at) !== "New") marks.set(change.at, change.change === "added" ? "New" : "Changed");
  /** A small flag on a part or line that is new or different in this revision. */
  const mark = (id: string) => (marks.has(id) ? html` <em class="changed">${marks.get(id)}</em>` : html``);
  const kept = new Map(shown.parts.flatMap((part) => (part.kind === "lines" ? part.lines : [])).map((line) => [line.id, line]));
  const refused = new Map(view.problems.map((p) => [p.at, p.problem]));
  const left = new Set(view.todo.map((p) => p.at));
  const lastLines = doc.parts.findLast((part) => part.kind === "lines");
  const seen = new Set<string>();

  /** What is wrong with an answer, under the part it belongs to. */
  const wrong = (at: string, todo: string) =>
    refused.has(at)
      ? html`<p class="problem" role="alert">${refused.get(at)}</p>`
      : options.pressed && left.has(at)
        ? html`<p class="problem" role="alert">${todo}</p>`
        : html``;

  const amount = (id: string, qty: number, unitCents: number) => {
    const line = kept.get(id);
    return html`<span class="amount ${line ? "" : "off"}" id="amount-${id}" data-live-output>${money(line ? line.cents : qty * unitCents, currency)}</span>`;
  };
  type Item = Extract<Doc["parts"][number], { kind: "lines" }>["items"][number];
  const detail = (item: Item) => {
    const qty = kept.get(item.id)?.qty ?? item.qty;
    const each = `${money(item.unitCents, currency)} each`;
    if (item.qtyRange)
      return html`<span class="detail"><label>${item.unit ? html`How many ${unitWord(item.qtyRange.max, item.unit)}` : "Quantity"}
        <input type="number" name="qty.${item.id}" value="${qty}" min="${item.qtyRange.min}" max="${item.qtyRange.max}" step="1" inputmode="numeric" required></label>
        <span>${item.qtyRange.min} to ${item.qtyRange.max}, ${each}</span>${wrong(`qty.${item.id}`, "")}</span>`;
    return item.qty === 1 && !item.unit ? html`` : html`<span class="detail">${item.qty}${item.unit ? ` ${unitWord(item.qty, item.unit)}` : ""} × ${money(item.unitCents, currency)}</span>`;
  };
  const allItems = doc.parts.flatMap((part) => (part.kind === "lines" ? part.items : []));
  const features = (item: Item) => (item.features?.length ? html`<ul class="features">${item.features.map((point) => html`<li>${point}</li>`)}</ul>` : html``);
  const row = (item: Item) => {
    const kind = item.kind ?? "fixed";
    const qty = kept.get(item.id)?.qty ?? item.qty;
    if (kind === "fixed")
      return html`<li class="item" id="t-${item.id}">
        <span class="what"><span class="text">${item.text}${mark(item.id)}</span>${detail(item)}${features(item)}</span>
        ${amount(item.id, qty, item.unitCents)}
      </li>`;
    if (kind === "optional")
      return html`<li class="item pick" id="t-${item.id}">
        <span class="what"><label class="tick"><input type="checkbox" name="on.${item.id}" value="1" ${kept.has(item.id) ? html`checked` : ""}> <span class="text">${item.text}</span> <em>optional</em>${mark(item.id)}</label>${detail(item)}${features(item)}</span>
        ${amount(item.id, qty, item.unitCents)}
      </li>`;
    const group = item.group ?? "";
    if (seen.has(group)) return html``;
    seen.add(group);
    const choices = allItems.filter((other) => other.kind === "choice" && other.group === group);
    // Lines that list what they include are laid side by side, to compare.
    if (choices.some((choice) => choice.features?.length))
      return html`<li class="item group compare">
        <fieldset>
          <legend>${group}: pick one</legend>
          <div class="cards">
            ${choices.map(
              (choice) => html`<label class="card-pick">
                <span class="card-top"><input type="radio" name="group.${group}" value="${choice.id}" ${kept.has(choice.id) ? html`checked` : ""}> <span class="text">${choice.text}</span>${mark(choice.id)}</span>
                ${amount(choice.id, kept.get(choice.id)?.qty ?? choice.qty, choice.unitCents)}
                ${choice.features?.length ? html`<ul class="features">${choice.features.map((point) => html`<li>${point}</li>`)}</ul>` : ""}
                ${detail(choice)}
              </label>`,
            )}
          </div>
        </fieldset>
      </li>`;
    return html`<li class="item group">
      <fieldset>
        <legend>${group}: pick one</legend>
        <ul>
          ${choices.map(
            (choice) => html`<li class="item pick">
              <span class="what"><label class="tick"><input type="radio" name="group.${group}" value="${choice.id}" ${kept.has(choice.id) ? html`checked` : ""}> <span class="text">${choice.text}</span>${mark(choice.id)}</label>${detail(choice)}</span>
              ${amount(choice.id, kept.get(choice.id)?.qty ?? choice.qty, choice.unitCents)}
            </li>`,
          )}
        </ul>
      </fieldset>
    </li>`;
  };
  const taxRate = doc.tax ? rateSays(doc.tax) : "";
  const totals = html`<div id="totals" aria-live="polite" data-live-output>
    <dl class="totals">
      <div><dt>Subtotal</dt><dd>${money(shown.subtotalCents, currency)}</dd></div>
      ${doc.tax ? html`<div><dt>${doc.tax.label ?? "Tax"} (${taxRate})${doc.tax.number ? html` <small>no. ${doc.tax.number}</small>` : ""}</dt><dd>${money(shown.taxCents, currency)}</dd></div>` : ""}
      <div class="total"><dt>Total${currency === "CAD" || currency === "USD" ? ` (${currency})` : ""}</dt><dd>${money(shown.totalCents, currency)}</dd></div>
    </dl>
  </div>`;

  const parts = doc.parts.map((part) => {
    switch (part.kind) {
      case "heading":
        return html`<h2 class="part-heading" id="t-${part.id}">${part.text}${mark(part.id)}</h2>`;
      case "text":
        return html`<div class="part-text ${marks.has(part.id) ? "flagged" : ""}" id="t-${part.id}">${marks.has(part.id) ? html`<p class="flag">${mark(part.id)}</p>` : ""}${paragraphs(part.text)}</div>`;
      case "notice":
        return html`<p class="required-notice" id="t-${part.id}">${part.text}${mark(part.id)}</p>`;
      case "lines":
        return html`${part.title ? html`<h2 class="lines-title">${part.title}</h2>` : ""}
          <ul class="items" id="t-${part.id}">${part.items.map(row)}</ul>
          ${part === lastLines ? totals : ""}`;
      case "choice": {
        const picked = answers.choice?.[part.id] ?? part.picked;
        const at = `choice.${part.id}`;
        return html`<fieldset class="ask ${left.has(at) ? "open" : ""}" id="p-${part.id}">
          <legend>${part.ask}${mark(part.id)}</legend>
          ${part.options.map(
            (option) => html`<label class="tick"><input type="radio" name="choice.${part.id}" value="${option.id}" ${picked === option.id ? html`checked` : ""} required> <span class="text">${option.text}</span></label>`,
          )}
          ${wrong(at, "Pick one to continue.")}
        </fieldset>`;
      }
      case "field": {
        const at = `field.${part.id}`;
        const value = answers.field?.[part.id] ?? "";
        const needed = part.required !== false;
        const name = `field.${part.id}`;
        const control =
          part.type === "text"
            ? (part.maxLength ?? 2000) > 120
              ? html`<textarea name="${name}" rows="3" maxlength="${part.maxLength ?? 2000}" ${needed ? html`required` : ""}>${value}</textarea>`
              : html`<input name="${name}" value="${value}" maxlength="${part.maxLength ?? 2000}" ${needed ? html`required` : ""}>`
            : part.type === "number"
              ? html`<input type="number" name="${name}" value="${value}" step="1" inputmode="numeric" ${part.min !== undefined ? html`min="${part.min}"` : ""} ${part.max !== undefined ? html`max="${part.max}"` : ""} ${needed ? html`required` : ""}>`
              : html`<input type="date" name="${name}" value="${value}" ${part.min ? html`min="${part.min}"` : ""} ${part.max ? html`max="${part.max}"` : ""} ${needed ? html`required` : ""}>`;
        return html`<div class="ask ${left.has(at) ? "open" : ""}" id="p-${part.id}">
          <label class="field"><span>${part.ask}${needed ? "" : html` <em>optional</em>`}${mark(part.id)}</span>${control}</label>
          ${wrong(at, "Fill this in to continue.")}
        </div>`;
      }
      case "acknowledge": {
        const at = `ack.${part.id}`;
        return html`<div class="ask ack ${left.has(at) ? "open" : ""}" id="p-${part.id}">
          <label class="check"><input type="checkbox" name="ack.${part.id}" value="1" ${answers.ack?.[part.id] ? html`checked` : ""} required> <span>${part.text}${mark(part.id)}</span></label>
          ${wrong(at, "Tick this to continue.")}
        </div>`;
      }
      case "schedule": {
        const settled = shown.parts.find((one) => one.id === part.id);
        return html`<div class="schedule ${marks.has(part.id) ? "flagged" : ""}" id="s-${part.id}" data-live-output>${marks.has(part.id) ? html`<p class="flag">${mark(part.id)}</p>` : ""}${scheduleTable(part.title, settled?.kind === "schedule" ? settled.steps : [], currency, mark)}</div>`;
      }
      case "ladder": {
        const settled = shown.parts.find((one) => one.id === part.id);
        return html`<div class="refunds ${marks.has(part.id) ? "flagged" : ""}" id="s-${part.id}" data-live-output>${marks.has(part.id) ? html`<p class="flag">${mark(part.id)}</p>` : ""}${ladderView(part.title, settled?.kind === "ladder" ? settled.rungs : [], mark)}</div>`;
      }
      case "term": {
        const settled = shown.parts.find((one) => one.id === part.id);
        return html`<div class="term-part ${marks.has(part.id) ? "flagged" : ""}" id="s-${part.id}" data-live-output>${settled?.kind === "term" ? termView(part.title, settled.term, mark, part.id) : ""}</div>`;
      }
    }
  });
  // A part with notes from the reader's assistant is laid out with them beside it.
  const noted = doc.parts.map((part) => options.assistant?.beside(part.id));
  // A part with a "when" sits in its own box, hidden and switched off (so it asks nothing) while the "when" doesn't hold.
  const away = new Set(shown.parts.flatMap((part) => (part.hidden ? [part.id] : [])));
  const boxed = parts.map((drawn, i) => {
    const part = doc.parts[i]!;
    if (!("when" in part) || !part.when) return drawn;
    const off = away.has(part.id);
    return html`<div class="when" id="w-${part.id}" ${off ? html`hidden` : ""}><fieldset class="when-box" ${off ? html`disabled` : ""}>${drawn}</fieldset></div>`;
  });
  const asking = draft ? undefined : options.agent;
  // A private question can be asked at any clause, by the person this was sent to.
  const clauses = asking?.me || asking?.connect ? clausesOf(doc) : undefined;
  const laid = boxed.map((drawn, i) => {
    const part = doc.parts[i]!;
    // A part switched off by a "when" asks nothing, and nothing is asked about it.
    const here = asking && !order && asking.toSender?.some((a) => a.at === part.id) && part.kind !== "heading" && !("when" in part && part.when) ? askHere(asking, part.id) : undefined;
    const clause = clauses?.get(part.id);
    const icon = asking && clause?.asks ? askIcon(asking, clause) : "";
    const kind = clause ? `clause ${clause.section ? "section" : ""} ${clause.asks ? "" : "follows"}` : "";
    const one = noted[i]
      ? html`<div class="noted ${kind}" id="note-${part.id}"><div class="noted-part">${options.assistant?.mark ? options.assistant.mark(part.id, drawn) : drawn}${icon}${here ?? ""}</div>${noted[i]}</div>`
      : here || clause
        ? html`<div class="${here ? "askable" : ""} ${kind}" id="ask-${part.id}">${drawn}${icon}${here ?? ""}</div>`
        : drawn;
    // On a draft each part has a home the page can keep track of, so it moves smoothly when an edit lands rather than being redrawn in a jump.
    return draft ? html`<div class="part" data-part="${doc.parts[i]!.id}">${one}</div>` : one;
  });
  // A change order asks for its signature right under the last thing it changes: the same document, the change marked in place, one button.
  const touched = (part: Doc["parts"][number]) => marks.has(part.id) || (part.kind === "lines" && part.items.some((item) => marks.has(item.id)));
  const agreeAt = order ? doc.parts.findLastIndex(touched) : -1;
  if (order) laid.splice(agreeAt + 1, 0, changeReview({
    id: state.docId, k: order.k, since: order.since, from: doc.from.name,
    notes: order.notes.map(n => n.note), changes: order.changes, currency,
    was: order.wasTotalCents, proposed: hasLines(doc) ? shown.totalCents : undefined,
    expired: options.expired, paused: options.paused || Boolean(after), live: true,
  }));
  const canPick = allItems.some((item) => (item.kind ?? "fixed") !== "fixed" || item.qtyRange);
  const asks = doc.parts.filter((part) => part.kind === "choice" || part.kind === "field" || part.kind === "acknowledge").length;
  const todo = view.todo.length;

  const liveReady = readyToSign(doc.signers, state.version);
  const liveLater = doc.signers.filter((one) => !liveReady.some((r) => r.id === one.id));

  return html`<article class="paper ${noted.some(Boolean) ? "has-notes" : ""}">
    ${docHeader(doc, draft ? `live draft, revision ${draft.rev}` : order ? `change order ${order.k}${options.expired ? ", expired" : ""}` : options.expired ? "expired" : state.rev > 1 ? `revision ${state.rev}` : "not signed yet", doc.expiresAt && !draft && !options.expired ? doc.expiresAt : undefined)}
    <div class="review-tools">
      ${options.agent && options.assistant?.open ? aiControl(options.agent, options.assistant.open, state.docId, Boolean(options.assistant.panel)) : ""}
      ${asideLinks({ notes: noted.some(Boolean), assistant: Boolean(options.assistant?.panel), plainRead: Boolean(options.plainRead) })}
    </div>
    ${doc.form ? formBlock({ form: doc.form, signers: doc.signers, href: `/d/${state.docId}/form.pdf`, timeZone: doc.timeZone ?? options.timeZone, readOnly: options.expired }) : ""}
    ${
      changed
        ? html`<section class="notice info whats-new" aria-label="What changed">
            <p><strong>${changed.returning ? "This changed since you last looked." : html`Revised ${when(changed.notes.at(-1)?.at ?? state.head.at)}.`}</strong>
              ${told.length === 1 ? html`${doc.from.name} says: ${told[0]!.note}` : ""}</p>
            ${told.length > 1 ? html`<p>${doc.from.name} says:</p><ul class="said">${told.map((n) => html`<li>${n.note}</li>`)}</ul>` : ""}
            ${
              changed.changes.length
                ? html`<ul class="changes">${changed.changes.map((c) => html`<li class="${c.change}">${c.say}</li>`)}</ul>`
                : html`<p>Nothing in the document itself reads differently.</p>`
            }
            ${options.signAgain?.length ? html`<p>${inList(options.signAgain)} signed the earlier version, and ${options.signAgain.length === 1 ? "needs" : "need"} to sign this one too.</p>` : ""}
          </section>`
        : ""
    }
    ${notice("info", options.info)}${notice("error", options.error)}
    <form method="post" action="${draft?.action ?? `/d/${state.docId}`}" id="picks" data-live
      data-review="${state.version?.n ?? 0}-${options.paused ? "paused" : options.expired ? "expired" : "open"}">
      <input type="hidden" name="picked" value="1">
      <input type="hidden" name="rev" value="${state.rev}">
      ${options.asSigner ? html`<input type="hidden" name="as" value="${options.asSigner}">` : ""}
      ${draft && !doc.parts.length ? html`<p class="draft-empty">The agreement appears here as you talk.</p><div class="sketch" data-sketch hidden></div>` : ""}
      ${laid}
      ${draft && doc.parts.length ? html`<div class="sketch sketch-after" data-sketch hidden></div>` : ""}
      ${canPick || asks ? html`<p class="notice error" role="status" data-update-error hidden>Your changes are still here. Refresh the agreement to see the updated terms.</p>
        <p class="update"><button class="quiet" data-update formnovalidate>Refresh agreement</button></p>` : ""}
      ${
        order || draft
          ? ""
          : html`<div class="next">
        <div class="kept" data-kept hidden><p>This agreement was updated, so your earlier choices were reset: <span data-kept-list></span>.</p><button type="button" class="quiet">Use my earlier choices</button></div>
        ${hasLines(doc) ? html`<p class="next-total" id="next-total" data-live-output><span>Total</span> <strong>${money(shown.totalCents, currency)}</strong></p>` : ""}
        ${turn}
        ${options.paused || turn ? "" : html`<div class="next-say">
          <p id="todo" aria-live="polite" data-live-output>${
            options.expired
              ? html`<strong>This offer has expired.</strong> `
              : asks === 0
                ? ""
                : todo === 0
                  ? html`<strong>Everything is answered.</strong> `
                  : html`<strong>${todo} ${todo === 1 ? "thing" : "things"} left to answer</strong> before you can continue. `
          }</p>
          <p>${options.expired ? `Ask ${doc.from.name} to send an updated copy if you still want to sign.` : `${canPick && asks === 0 ? "Happy with your choices? " : ""}You sign right here, on this page, and you can change an answer until you do.`}</p>
        </div>`}
        ${options.paused || turn ? "" : options.expired ? html`<button type="button" disabled>Offer expired</button>` : html`<button formmethod="post" formaction="/d/${state.docId}/freeze">Continue to sign</button>`}
      </div>`
      }
    </form>
    ${asking && clauses ? askPanel(asking, state.rev) : ""}
    ${draft?.status ?? ""}
    ${order ? turn : ""}
    ${options.asks ?? ""}
    ${
      options.assistant?.panel || options.plainRead
        ? html`<div class="after-doc">${options.assistant?.panel ?? ""}${options.plainRead ? plainReadSlot(options.plainRead, "reader") : ""}</div>`
        : ""
    }
    ${
      state.invoices.length
        ? html`<section class="billing">
            <h2>Invoices and payments</h2>
            ${billing(state, doc.currency, { signedTotal: order?.wasTotalCents, agreedTotal: order?.agreedTotal })}
          </section>`
        : ""
    }
    ${options.dataUrl ? html`<p class="hint for-ai"><a href="${options.dataUrl}">Agreement and changes for AI assistants (JSON)</a></p>` : ""}
  </article>`;
}

/** A frozen version drawn on the page the way the reader left it: the same
 * parts in the same places as the live page, with the answers in ink. With
 * `changeHref`, each answer has a way back to change it. */
function settled(frozen: FrozenDoc, changeHref?: string, changes: Change[] = [], standing?: { due: Obligations; from: string }): Html {
  const currency = frozen.currency;
  const marks = new Map<string, "New" | "Changed">();
  for (const one of changes) if (one.change !== "removed" && marks.get(one.at) !== "New") marks.set(one.at, one.change === "added" ? "New" : "Changed");
  const mark = (id: string) => (marks.has(id) ? html` <em class="changed">${marks.get(id)}</em>` : html``);
  const change = (id?: string) => (changeHref ? html` <a class="change-answer" href="${changeHref}${id ? `#p-${id}` : ""}">Change</a>` : html``);
  const lastLines = frozen.parts.findLast((part) => part.kind === "lines");
  const taxRate = rateSays({ bps: frozen.taxBps, bpsHundredths: frozen.taxBpsHundredths });
  const totals = html`<dl class="totals">
    <div><dt>Subtotal</dt><dd>${money(frozen.subtotalCents, currency)}</dd></div>
    ${frozen.taxBps > 0 || frozen.taxLabel ? html`<div><dt>${frozen.taxLabel ?? "Tax"} (${taxRate})${frozen.taxNumber ? html` <small class="tax-number">no. ${frozen.taxNumber}</small>` : ""}</dt><dd>${money(frozen.taxCents, currency)}</dd></div>` : ""}
    <div class="total"><dt>Total${currency === "CAD" || currency === "USD" ? ` (${currency})` : ""}</dt><dd>${money(frozen.totalCents, currency)}</dd></div>
  </dl>`;
  return html`${frozen.parts.map((part) => {
    switch (part.kind) {
      case "heading":
        return html`<h2 class="part-heading">${part.text}${mark(part.id)}</h2>`;
      case "text":
        return html`<div class="part-text ${marks.has(part.id) ? "flagged" : ""}">${marks.has(part.id) ? html`<p class="flag">${mark(part.id)}</p>` : ""}${paragraphs(part.text)}</div>`;
      case "notice":
        return html`<p class="required-notice">${part.text}${mark(part.id)}</p>`;
      case "lines":
        return html`${part.title ? html`<h2 class="lines-title">${part.title}</h2>` : ""}
          <ul class="items">
            ${part.lines.map(
              (line) => html`<li class="item">
                <span class="what"><span class="text">${line.text}${mark(line.id)}</span>${line.qty === 1 && !line.unit ? "" : html`<span class="detail">${line.qty}${line.unit ? ` ${unitWord(line.qty, line.unit)}` : ""} × ${money(line.unitCents, currency)}</span>`}${line.features?.length ? html`<ul class="features">${line.features.map((point) => html`<li>${point}</li>`)}</ul>` : ""}</span>
                <span class="amount">${money(line.cents, currency)}</span>
              </li>`,
            )}
            ${part.left.map((line) => html`<li class="item left-off"><span class="what"><span class="text">${line.text}</span></span><span class="amount">not taken</span></li>`)}
          </ul>
          ${part.left.length && changeHref ? html`<p class="hint">${change()} what you picked</p>` : ""}
          ${part === lastLines ? totals : ""}`;
      case "choice":
        return html`<div class="ask answered">
          <p class="asked"><span>${part.ask}${mark(part.id)}</span>${change(part.id)}</p>
          <p class="answer">${part.picked.text}</p>
          ${part.left.length ? html`<p class="hint">Not chosen: ${part.left.map((option) => option.text).join("; ")}</p>` : ""}
        </div>`;
      case "field":
        return html`<div class="ask answered">
          <p class="asked"><span>${part.ask}${mark(part.id)}</span>${change(part.id)}</p>
          ${part.value === undefined ? html`<p class="hint">Left blank</p>` : html`<p class="answer">${part.type === "date" ? longDate(String(part.value)) : String(part.value)}</p>`}
        </div>`;
      case "acknowledge":
        return html`<div class="ask answered ack">
          <p class="answer ticked"><span>${part.text}${mark(part.id)}</span>${change(part.id)}</p>
        </div>`;
      case "schedule":
        return html`<div class="schedule" id="s-${part.id}">${scheduleTable(part.title, part.steps, currency, mark, standing)}</div>`;
      case "ladder":
        return html`<div class="refunds">${ladderView(part.title, part.rungs, mark)}</div>`;
      case "term":
        return html`<div class="term-part">${termView((part.title ?? "Term") + " as signed", part.term, mark, part.id)}</div>`;
    }
  })}`;
}


/** The signature line at the foot of the agreement: drawn on, never in a box. */
function sigLine(mark: string | undefined): Html {
  return html`<div class="sig-line">
    <span id="pad-label" class="visually-hidden">Draw your signature</span>
    <div class="pad-wrap">
      <span class="pad-x" aria-hidden="true">×</span>
      <canvas class="pad" width="1000" height="300" data-pad aria-labelledby="pad-label" aria-describedby="pad-warning" tabindex="0"></canvas>
      <span class="pad-hint" aria-hidden="true">Sign here</span>
      <button type="button" class="link pad-clear" data-clear ${mark ? "" : html`hidden`}>Clear</button>
    </div>
    <p class="problem" id="pad-warning" role="alert" hidden>Draw your signature on the line before signing.</p>
    <input type="hidden" name="mark" value="${mark ?? ""}">
    <noscript><p class="notice error">Drawing a signature needs JavaScript. Turn it on to sign.</p></noscript>
  </div>`;
}

/** Under the line: the signer's name, typed in their ink, and the day. */
function sigUnder(name: string, expected = "", confirm = false): Html {
  const today = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  const typed = name.trim();
  const mismatch = Boolean(expected && typed && !sameSignerName(typed, expected));
  return html`<div class="sig-under">
    <input name="name" aria-label="Your full name" placeholder="Your full name" autocomplete="name" value="${name}" maxlength="200" required data-expected-name="${expected}">
    <span class="sig-date" data-today>${today}</span>
  </div>
  <p class="notice error" role="alert" data-name-warning ${mismatch ? "" : "hidden"}>You typed “${typed}”, but this agreement was sent to ${expected}. Check the name, or confirm you want to sign as “${typed}”.</p>
  <label class="check name-confirm" data-name-confirm ${mismatch ? "" : "hidden"}><input type="checkbox" name="confirm_name" value="1"${mismatch && confirm ? html` checked` : ""}> <span>Sign as the name I typed, even though it is different.</span></label>`;
}

export function signPage(options: {
  /** The zone days are counted in when the agreement names none. */
  timeZone?: string;
  paused?: boolean;
  asks?: Html;
  frozen: FrozenDoc;
  state: DocState;
  consent: string;
  challengeId?: string;
  expiredCode?: boolean;
  expiresAt?: string;
  demoCode?: string;
  typedName?: string;
  mark?: string;
  fields?: Record<string, string | boolean>;
  confirmName?: boolean;
  error?: string;
  info?: string;
  expired?: boolean;
  /** What the reader's own assistant flagged, shown once more before they sign. */
  assistant?: Html;
  /** Where YesDoc's plain read of this revision is served. */
  plainRead?: string;
  /** For a change order: what it changes, so each change is marked where it is. */
  changes?: Change[];
  /** A signer still to sign whose email this browser confirmed with a code before: they sign without a new one. */
  remembered?: { signer: string; on: string };
  /** Optional signer id from a direct ?as= link to pre-select that signer. */
  preferredSigner?: string;
  /** This signer just finished. Other signers still have to review the same version. */
  justSigned?: boolean;
  /** Where a signer's code goes, masked: their email, or their phone when codes go by text. */
  codeGoesTo?: (signer: { email: string; phone?: string }) => string;
}): Html {
  const { frozen, state } = options;
  const id = state.docId;
  const n = frozen.n;
  const done = state.version?.signatures ?? [];
  const pending = stillToSign(frozen.signers, state.version);
  const turn = readyToSign(frozen.signers, state.version);
  const ready = turn.filter((one) => !pendingSignerAsk(state, one.id));
  const later = pending.filter((one) => !turn.some((r) => r.id === one.id));
  const nameOf = (signerId: string) => frozen.signers.find((one) => one.id === signerId)?.name ?? signerId;
  // Who the code on screen was sent for, who their direct ?as= link names, or who is up next when only one is ready.
  const coded = options.challengeId ? state.codeFor[options.challengeId] : undefined;
  const codedSigner = ready.find((one) => one.id === coded);
  const preferred = !codedSigner && options.preferredSigner ? ready.find((one) => one.id === options.preferredSigner) : undefined;
  const preferredLater = !codedSigner && !preferred && options.preferredSigner ? later.find((one) => one.id === options.preferredSigner) : undefined;
  // The person returning through their invitation or a used code should
  // never land on someone else's signing form, even on a shared device.
  const completed = done.find((one) => one.signer === options.preferredSigner || one.signer === coded);
  const waiting = Boolean(options.justSigned || completed);
  const signer = codedSigner ?? preferred ?? (preferredLater ? undefined : ready.length === 1 ? ready[0] : undefined);
  // A link to a code used by an earlier signer now belongs on the waiting
  // step. Codes from before multiple signers were supported have no signer id.
  const challengeId = codedSigner || (!coded && frozen.signers.length === 1) ? options.challengeId : undefined;
  const to = signer ? (options.codeGoesTo?.(signer) ?? maskEmail(signer.email)) : maskEmail("");
  // No code in hand and this device already confirmed a signer whose turn it is now (and not overridden by a different ?as= link).
  const known = !challengeId && !preferredLater && options.remembered && (!preferred || options.remembered.signer === preferred.id)
    ? ready.find((one) => one.id === options.remembered!.signer)
    : undefined;
  const activeSigner = !waiting && !options.expired && (challengeId || known) ? (known ?? signer) : undefined;
  const signerFields =
    frozen.form && activeSigner
      ? frozen.form.places
          .map((place, idx) => ({ place, key: placeKey(place, idx) }))
          .filter(({ place }) => place.signer === activeSigner.id && (place.kind === "text" || place.kind === "check"))
          .sort((a, b) => a.place.page - b.place.page || b.place.y - a.place.y || a.place.x - b.place.x)
      : [];
  const fieldsHtml = signerFields.length
    ? html`<fieldset class="signer-fields">
        <legend>Form fields</legend>
        <p class="hint">Fill these in here or on the PDF.</p>
        ${signerFields.map(({ place, key }) => {
          const title = place.label?.trim() || (place.kind === "check" ? `Checkbox (page ${place.page})` : `Field (page ${place.page})`);
          const saved = options.fields?.[key];
          if (place.kind === "check") {
            return html`<div class="signer-field-row">
              <label class="check"><input type="checkbox" name="field_c_${key}" value="1" data-pdf-field="${key}"${saved === true ? html` checked` : ""}${place.required ? html` required` : ""}> <span>${title}${place.required ? html` <em class="req-tag">required</em>` : ""}</span></label>
              <button type="button" class="link field-locate" data-jump-spot="${key}" aria-label="Page ${place.page}, ${title}" hidden>Page ${place.page}</button>
            </div>`;
          }
          return html`<div class="signer-field-row">
            <label class="field"><span>${title}${place.required ? html` <em class="req-tag">required</em>` : ""}</span><input type="text" name="field_t_${key}" value="${typeof saved === "string" ? saved : ""}" maxlength="500" data-pdf-field="${key}"${place.required ? html` required` : ""}></label>
            <button type="button" class="link field-locate" data-jump-spot="${key}" aria-label="Page ${place.page}, ${title}" hidden>Page ${place.page}</button>
          </div>`;
        })}
      </fieldset>`
    : html``;
  const several = frozen.signers.length > 1;
  const pdf = `/d/${id}/v/${n}.pdf`;
  const order = frozen.change;
  const status = waiting || done.length ? "waiting for signatures" : "not signed yet";
  return html`<article class="paper">
    ${docHeader(frozen, options.expired ? "expired" : order ? `change order ${order.k}, ${status}` : status, frozen.expiresAt && !options.expired ? frozen.expiresAt : undefined)}
    ${frozen.form ? formBlock({ form: frozen.form, signers: frozen.signers, href: `/d/${id}/form.pdf`, signedIds: done.map((one) => one.signer), activeSigner: activeSigner?.id, timeZone: frozen.timeZone ?? options.timeZone, readOnly: waiting || options.expired }) : ""}
    ${settled(frozen, done.length || options.expired ? undefined : `/d/${id}?edit=1`, options.changes)}
    <section class="sign-here" id="sign">
      <h2>${options.expired ? (order ? `Change order ${order.k}` : "Signing closed") : waiting ? "Signing progress" : order ? `Sign change order ${order.k}` : "Sign"}</h2>
      <p class="sign-pdf"><a href="${pdf}" target="_blank" rel="noopener">View PDF</a> · Version ${n}</p>
      ${options.assistant ?? ""}
      ${order ? changeReview({
        id, k: order.k, since: order.since, from: frozen.from.name, notes: [order.note],
        changes: order.changes, currency: frozen.currency, was: order.wasUnpriced ? undefined : order.wasTotalCents,
        proposed: hasLines(frozen) ? frozen.totalCents : undefined, expired: options.expired,
      }) : ""}
      ${notice("info", options.info ?? (completed ? `${nameOf(completed.signer)} has already signed this ${order ? "change order" : "agreement"}.` : undefined))}${notice("error", options.error)}
      ${
        done.length
          ? html`<ul class="signed-so-far">${done.map((one) => html`<li><strong>${nameOf(one.signer)}</strong> signed ${when(one.at)}</li>`)}</ul>
              ${options.expired ? "" : html`<p>Still to sign: ${inList(pending.map((one) => one.name))}</p>`}`
          : several && !options.expired && !(later.length && ready.length)
            ? html`<p>${frozen.signers.length} people sign this: ${frozen.signers.map((one) => one.name).join(", ")}. Each reviews and signs the same document.</p>`
            : ""
      }
      ${
        later.length && !options.expired && ready.length
          ? html`<p class="notice info">Signing in order: <strong>${inList(ready.map((one) => one.name))}</strong> ${ready.length === 1 ? "signs" : "sign"} ${done.length ? "next" : "first"}, then ${inList(later.map((one) => one.name))}.</p>`
          : ""
      }
      ${
        options.expired
          ? order ? "" : html`<p class="notice error" role="alert">This agreement expired ${frozen.expiresAt ? when(frozen.expiresAt) : ""} and can no longer be signed. Ask ${frozen.from.name} to send a new copy.</p>`
          : waiting ? html`<p class="hint"><a href="/d/${id}#sign">Open as another signer</a></p>`
          : options.paused ? ""
          : challengeId
          ? html`<form method="post" action="/d/${id}/code" id="resend-code" hidden><input type="hidden" name="n" value="${n}">${signer ? html`<input type="hidden" name="signer" value="${signer.id}">` : ""}</form>
              <form method="post" action="/d/${id}/sign" id="sign-form" class="sig-block">
                <input type="hidden" name="challenge" value="${challengeId}">
                ${fieldsHtml}
                <label class="check agree"><input type="checkbox" name="agree" value="1" required> <span>${options.consent}</span></label>
                ${sigLine(options.mark)}
                ${sigUnder(options.typedName ?? "", signer?.name ?? "", options.confirmName)}
                <div class="sig-code">
                  <p class="code-said">A code was sent${several && signer ? html` for <strong>${signer.name}</strong>` : ""} to <strong>${to}</strong>. <button class="link" form="resend-code">Send again</button></p>
                  <div class="hint" role="status" data-resend-status></div>
                  <a hidden data-review-again href="/d/${id}">Review the current agreement</a>
                  ${options.demoCode !== undefined ? html`<p class="code-demo"${options.expiredCode ? " hidden" : ""}>Demo mode: your code is <strong class="code">${options.demoCode}</strong>.</p>` : ""}
                  <div class="sig-go">
                    <input class="code-box cells" name="code" aria-label="Code" inputmode="numeric" autocomplete="one-time-code" maxlength="64" required ${options.expiredCode ? "readonly " : options.error ? "" : html`autofocus `}data-code>
                    <button data-sign>${order ? `Sign change order ${order.k}` : "Sign"}</button>
                  </div>
                </div>
                ${options.demoCode !== undefined ? "" : html`<label class="check remember"><input type="checkbox" name="remember" value="1"> <span>Skip the code on this device for 30 days. Only on a private device.</span></label>`}
              </form>`
          : known
            ? html`<p>Signing as <strong>${known.name}</strong>. You confirmed <strong>${maskEmail(known.email)}</strong> with a code on this device on ${options.remembered!.on}, so no new code is needed.</p>
              <form method="post" action="/d/${id}/sign" id="sign-form" class="sig-block">
                <input type="hidden" name="remembered" value="1"><input type="hidden" name="signer" value="${known.id}">
                <input type="hidden" name="n" value="${n}">
                ${fieldsHtml}
                <label class="check agree"><input type="checkbox" name="agree" value="1" required> <span>${options.consent}</span></label>
                ${sigLine(options.mark)}
                ${sigUnder(options.typedName ?? known.name, known.name, options.confirmName)}
                <div class="sig-go"><button data-sign>${order ? `Sign change order ${order.k}` : "Sign"}</button></div>
              </form>
              <div class="not-me">
                <form method="post" action="/d/${id}/code"><input type="hidden" name="n" value="${n}"><input type="hidden" name="signer" value="${known.id}"><button class="link">Send me a code instead</button></form>
                <form method="post" action="/d/${id}/forget"><button class="link">Not ${known.name}? Forget this device</button></form>
              </div>`
          : preferredLater
            ? html`<p>This link is for <strong>${preferredLater.name}</strong>. You can read the agreement now; once <strong>${inList(ready.map((one) => one.name))}</strong> ${ready.length === 1 ? "finishes" : "finish"} signing, it will be your turn to sign right here.</p>
              <p class="hint"><a href="/d/${id}#sign">Are you ${ready.map((one) => one.name).join(" or ")}? Sign now</a></p>`
          : signer
            ? html`<p>${signer.name} · <strong>${to}</strong></p>
              <form method="post" action="/d/${id}/code"><input type="hidden" name="n" value="${n}"><input type="hidden" name="signer" value="${signer.id}"><button>Send me a code</button></form>
              ${preferred && ready.length > 1 ? html`<p class="hint"><a href="/d/${id}#sign">Not ${signer.name}? Choose another signer</a></p>` : ""}`
            : html`<form method="post" action="/d/${id}/code"><input type="hidden" name="n" value="${n}">
                <fieldset class="field"><legend>Who is signing now?</legend>
                  ${ready.map((one) => html`<label class="check"><input type="radio" name="signer" value="${one.id}" required> <span>${one.name}, code to ${options.codeGoesTo?.(one) ?? maskEmail(one.email)}</span></label>`)}
                </fieldset>
                <p>We’ll email the selected signer a one-time code.</p>
                <p><button>Send me a code</button></p>
              </form>`
      }
      ${done.length || options.expired || options.paused ? "" : html`<p class="hint"><a href="/d/${id}?edit=1">Edit answers</a></p>`}
    </section>
    ${waiting ? "" : options.asks ?? ""}
    ${options.plainRead ? html`<div class="after-doc">${plainReadSlot(options.plainRead, "reader")}</div>` : ""}
  </article>`;
}

/** Smooth SVG paths for a drawn signature mark in the pad's 1000 × 300 space. */
function signatureSvg(mark: Mark, name: string): Html {
  const num = (v: number) => Math.round(v * 10) / 10;
  const pt = (p: number[] | undefined): [number, number] => [p?.[0] ?? 0, p?.[1] ?? 0];
  const d = mark
    .map((stroke) => {
      if (stroke.length === 0) return "";
      const [x0, y0] = pt(stroke[0]);
      if (stroke.length === 1) return `M${num(x0)} ${num(y0)}L${num(x0 + 1)} ${num(y0 + 1)}`;
      if (stroke.length === 2) {
        const [x1, y1] = pt(stroke[1]);
        return `M${num(x0)} ${num(y0)}L${num(x1)} ${num(y1)}`;
      }
      const parts = [`M${num(x0)} ${num(y0)}`];
      for (let i = 1; i < stroke.length - 1; i += 1) {
        const [x, y] = pt(stroke[i]);
        const [nx, ny] = pt(stroke[i + 1]);
        parts.push(`Q${num(x)} ${num(y)} ${num((x + nx) / 2)} ${num((y + ny) / 2)}`);
      }
      const [lx, ly] = pt(stroke[stroke.length - 1]);
      parts.push(`L${num(lx)} ${num(ly)}`);
      return parts.join(" ");
    })
    .filter(Boolean)
    .join(" ");
  return html`<div class="sig sig-drawn"><svg viewBox="0 0 1000 300" preserveAspectRatio="xMinYMid meet" role="img" aria-label="Signature of ${name}"><path d="${d}" fill="none" stroke="currentColor" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/></svg></div>`;
}

export function signedPage(options: { setup?: boolean; frozen: FrozenDoc; state: DocState; justSigned: boolean; personalPdf?: boolean; signedBy?: string[]; signatures?: { name: string; at: string; mark?: Mark; expectedName?: string }[]; asks?: Html; due?: Obligations; checkout?: CheckoutView; testPayments?: boolean }): Html {
  const { frozen, state } = options;
  const signed = state.signed!;
  const pdf = `/d/${state.docId}/signed/${signed.n}.pdf`;
  if (options.personalPdf && frozen.form && signed.n === 1 && !frozen.change && !state.invoices.length) {
    return html`<article class="paper personal-ready">
      <h1>Your signed PDF is ready.</h1>
      <p class="signed-line"><span class="tick" aria-hidden="true"></span><strong>Signed by ${options.signatures?.[0]?.name ?? frozen.signers[0]!.name}</strong> · ${localWhen(signed.at)}</p>
      ${options.signatures?.[0]?.expectedName && !sameSignerName(options.signatures[0].name, options.signatures[0].expectedName) ? html`<p class="hint">Sent to ${options.signatures[0].expectedName}.</p>` : ""}
      <p class="actions"><a class="button" href="${pdf}?download=1">Download signed PDF</a></p>
      <p class="hint">To return it, attach this PDF to your reply. YesDoc hasn’t replied to the sender.</p>
      ${formBlock({ form: frozen.form, signers: frozen.signers, href: pdf, signed: true, personalTitle: frozen.title })}
      <p class="sig-pdf"><a href="${pdf}">View signed PDF</a> · <a href="/d/${state.docId}/record">Signing record</a></p>
    </article>`;
  }
  const head = options.justSigned ? "Signed. Thank you." : frozen.change ? `Change order ${frozen.change.k} signed` : "Signed";
  const entries = options.signatures?.length
    ? options.signatures
    : (options.signedBy?.length ? options.signedBy : frozen.signers.map((one) => one.name)).map((name) => ({ name, at: signed.at, mark: undefined as Mark | undefined, expectedName: undefined as string | undefined }));
  const by = entries.map((one) => one.name);
  const latest = options.testPayments ? state.stepPayments.at(-1) : undefined;
  const lastTest = latest?.source === "stripe" ? latest : undefined;
  const signatures = html`<section class="signed-by">
      <div class="sig-blocks">${entries.map(
              (entry) => html`<div class="sig-block">${entry.mark ? signatureSvg(entry.mark, entry.name) : ""}<p class="sig">${entry.name}</p><p class="sig-who"><b>${entry.name}</b>${entry.expectedName && !sameSignerName(entry.name, entry.expectedName) ? html`<br>Sent to ${entry.expectedName}` : ""}<br>Signed ${localWhen(entry.at)}</p></div>`,
            )}<div class="sig-block sent"><p class="sig-who"><b>Sent by ${frozen.from.name}</b>${frozen.from.email ? html`<br>${frozen.from.email}` : ""}</p></div></div>
      <p class="sig-pdf"><a href="/d/${state.docId}/record">Signing record</a> · Signed version ${signed.n}</p>
      ${
        frozen.change
          ? html`<div class="agreed-change">
              <p><strong>Change order ${frozen.change.k}, agreed ${when(signed.at)}.</strong> ${frozen.change.note}</p>
              ${frozen.change.changes.length ? html`<ul class="changes">${frozen.change.changes.map((say) => html`<li>${say}</li>`)}</ul>` : ""}
              <p class="hint">Before it, <a href="/d/${state.docId}/signed/${frozen.change.since}.pdf">version ${frozen.change.since}</a> was the agreement.</p>
            </div>`
          : ""
      }
    </section>`;
  const plan = !frozen.form && !frozen.change && !options.checkout && !lastTest
    ? currentRetainer(options.due, frozen.totalCents) : undefined;
  if (plan) {
    const { total } = plan;
    return html`<article class="paper signed-retainer">
      ${docHeader(frozen, "signed", undefined, html`Signed by <strong>${inList(by)}</strong><span class="signed-separator"> ·</span> ${localWhen(signed.at)}`)}
      <div class="completion">
        <a class="button" href="${pdf}?download=1">Download signed PDF</a>
      </div>
      ${frozen.parts.map(part => part.kind === "notice" ? html`<p class="required-notice">${part.text}</p>` : "")}
      ${schedulePanel(state, frozen.signers)}
      ${retainerSummary(state.docId, signed.n, plan, frozen.currency, "signer")}
      ${options.asks ?? ""}
      <details class="signed-original" open><summary>Signed agreement and schedule</summary>
        ${settled(frozen, undefined, [], { due: options.due!, from: frozen.from.name })}
        ${signatures}
      </details>
      ${total !== frozen.totalCents ? scheduleDetails(state, options.due!, frozen.currency, { from: frozen.from.name }) : ""}
      ${state.invoices.length ? html`<section class="billing"><h2>Invoices and payments</h2>${billing(state, frozen.currency, { signedTotal: frozen.totalCents, agreedTotal: total })}</section>` : ""}
      <details class="signed-activity"><summary>History and receipts</summary>${strip(state.nodes, state.docId, state.invoices)}</details>
    </article>`;
  }
  const summarized = !options.checkout && !lastTest;
  return html`<article class="paper signed-document">
    ${docHeader(frozen, "")}
    <section class="signed-summary" aria-label="Signed agreement">
      <div class="completion">
        <p class="signed-line"><span><span class="tick" aria-hidden="true"></span><strong>${head}</strong>${by.length && !options.justSigned ? html` by ${inList(by)}` : ""}</span>
          <span class="at">${localWhen(signed.at)}${frozen.change ? html` · replaces version ${frozen.change.since}` : ""}</span>
        </p>
        <a class="button" href="${pdf}?download=1">Download signed PDF</a>
      </div>
      ${summarized ? signedNext(options.due, frozen, state) : ""}
    </section>
    ${schedulePanel(state, frozen.signers)}
    ${options.checkout || lastTest ? html`<section id="checkout" aria-label="Test payments">
      ${lastTest ? html`<p class="stripe-confirmation hint" role="status">
        <strong>${lastTest.kind === "refund" ? "Test refund" : "Test payment received"} · ${money(lastTest.amountCents, frozen.currency)} ${frozen.currency}</strong>
        <span>No real money moved.</span>
        ${lastTest.kind === "payment" ? html`<a href="/d/${state.docId}/receipt/${lastTest.p}.pdf">Download test receipt</a>` : ""}
      </p>` : ""}
      ${options.checkout ? checkoutPanel(state.docId, options.checkout, frozen.currency, false) : ""}
    </section>` : ""}
    ${frozen.form ? formBlock({ form: frozen.form, signers: frozen.signers, href: pdf, signed: true }) : ""}
    ${settled(frozen, undefined, [], options.due ? { due: options.due, from: frozen.from.name } : undefined)}
    ${signatures}
    ${obligationsList(state, options.due, frozen.currency, { summarized, from: frozen.from.name, ...(hasLines(frozen) ? { signedTotal: frozen.totalCents } : {}) })}
    ${options.asks ?? ""}
    ${
      state.invoices.length
        ? html`<section class="billing">
            <h2>Invoices and payments</h2>
            ${billing(state, frozen.currency, hasLines(frozen) ? { signedTotal: frozen.totalCents, agreedTotal: options.due?.agreedCents } : {})}
          </section>`
        : ""
    }
    <details class="signed-activity"><summary>History and receipts</summary>
      <p class="hint">Each signed PDF has a seal. <a href="/check">Check a copy</a> for changes.</p>
      ${strip(state.nodes, state.docId, state.invoices)}
    </details>
    ${options.justSigned ? html`<p class="hint"><a href="${options.setup ? "/connect" : "/"}">${options.setup ? "Create your own agreement" : "Try YesDoc"}</a></p>` : ""}
  </article>`;
}

export function checkPage(options: SealCertificates & { sealedBy: string }): Html {
  return html`<section class="entry-intro">
    <h1>Check a sealed PDF</h1>
    <p>Your browser checks the file for changes. The PDF stays on your device. Only its fingerprint goes to YesDoc.</p>
  </section>
  <section class="entry-panel" id="check" data-certificate="${options.certificate}"${options.finalCertificate === undefined ? "" : html` data-final-certificate="${options.finalCertificate}"`} data-sample-sha256="${SAMPLE_PDF_SHA256}">
    <div id="result" aria-live="polite"></div>
    <label class="drop">
      <span class="drop-icon" aria-hidden="true"></span>
      <strong>Choose a PDF, or drop one here</strong>
      <span class="hint">Checked in your browser</span>
      <input type="file" accept="application/pdf,.pdf" data-file>
    </label>
    <noscript><p class="notice error">Checking a file in your browser needs JavaScript.</p></noscript>
    <div class="checkSample">
      <a href="${SAMPLE_PDF_URL}" target="_blank" rel="noopener">View signed sample (PDF)</a>
      <button type="button" class="link" data-verify-sample>Check the sample</button>
    </div>
    <details>
      <summary>How verification works</summary>
      <p><strong>The PDF seal</strong> tells you if the file changed after sealing. Your browser checks it directly.</p>
      <p><strong>The signing record</strong> shows whether ${options.sealedBy} recorded this exact file. We use the file’s SHA-256 fingerprint to look up its version and seal time without sharing names or contents.</p>
      ${options.finalCertificate === undefined
        ? html`<p>Current certificate fingerprint <code class="hash">${options.certificate}</code>. ${options.selfMade ? "This site uses a self-issued certificate. " : ""}Your PDF reader applies its own certificate trust settings. The signing certificate in the PDF explains how signing was confirmed.</p>`
        : html`<p>Your PDF reader applies its own certificate trust settings. The signing certificate in the PDF explains how signing was confirmed.</p>${sealFingerprints(options)}`}
    </details>
  </section>
  <p class="entry-extra"><a href="/trust">What a signed agreement records</a></p>`;
}

/** The business uploads a PDF form, verifies or adjusts where each person signs, and sends it directly (or hands it to their AI). */
export function uploadPage(o: {
  studio?: boolean;
  selfServe?: boolean;
  selfEmail?: string;
  senderName?: string;
  senderEmail?: string;
  recentForms?: { docId: string; title: string; formName: string; signerCount: number; placeCount: number }[];
}): Html {
  return html`<header class="page-head" data-upload-heading>
      <div>
        <h1>Upload a PDF</h1>
        <p class="sub">${o.selfEmail ? "Sign a PDF you received or prepare one for someone else." : "We’ll look for names and signing spots. You check the details before sending."}</p>
      </div>
    </header>
    ${o.selfServe || o.studio ? html`<p class="upload-alternative">Prefer to talk it through? ${o.selfServe
      ? html`<a href="/connect?task=pdf">Prepare a PDF in your AI</a>`
      : html`<a href="/business/build">Describe the job with AI</a>`}</p>` : ""}
    <div class="form-studio" data-form-studio data-sender-name="${o.senderName ?? ""}" data-sender-email="${o.senderEmail ?? ""}" data-self-email="${o.selfEmail ?? ""}">
      <section class="card upload-card">
        <form data-upload>
          <label class="dropzone">
            <span class="dropzone-icon" aria-hidden="true"></span>
            <strong>Choose one or more PDFs</strong>
            <span class="hint">or drop PDFs here · up to 4 MB, 60 pages</span>
            <input type="file" accept="application/pdf,.pdf" multiple required>
          </label>
          <p class="dropzone-file" data-file hidden></p>
          <p class="hint">Only upload a form you’re allowed to share. AI may process text from its pages. <a href="/privacy#ai" target="_blank" rel="noopener">How YesDoc uses AI</a></p>
          <p class="actions"><button>Upload and find signature spots</button>
            ${o.selfEmail ? html`<button type="button" class="quiet" data-upload-self hidden>Sign it myself</button>` : ""}
            <button type="button" class="quiet" data-upload-sample>Try a sample listing agreement</button>
          </p>
        </form>
        <div data-result aria-live="polite"></div>
      </section>
      ${
        o.recentForms?.length
          ? html`<section class="card recent-forms" data-recent-forms aria-labelledby="recent-forms-h">
              <h2 id="recent-forms-h">Reuse a recent form</h2>
              <p class="hint">Choose a layout, then upload the new client’s PDF. Only signer positions and signing order carry over.</p>
              <ul class="recent-form-grid">
                ${o.recentForms.map(
                  (f) => html`<li><a class="recent-form-card" href="/business/upload?from=${f.docId}">
                    <strong>${f.formName}</strong>
                    <span class="recent-form-meta">${f.signerCount} ${f.signerCount === 1 ? "signer" : "signers"} · ${f.placeCount} ${f.placeCount === 1 ? "spot" : "spots"}</span>
                    <span class="recent-form-go">Use again →</span>
                  </a></li>`,
                )}
              </ul>
            </section>`
          : ""
      }
      <section class="form-editor" data-editor hidden aria-label="Place signatures and send"></section>
    </div>`;
}

/** Where YesDoc's plain read appears; /static/plain-read.js fills it. Both sides see the same notes. */
export function plainReadSlot(src: string, who: "reader" | "sender"): Html {
  return html`<section class="plain-read" id="plain-read" data-src="${src}" data-who="${who}" aria-live="polite" aria-label="Agreement summary">
    <p class="plain-read-wait">Preparing the summary…</p>
  </section>`;
}
