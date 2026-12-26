// A small change to a native agreement. Keep the signers, tax, branding,
// choices, dates and existing line IDs. The normal change-order flow still
// owns consent, delivery, the previous version and the payment schedule.
import { createHmac } from "node:crypto";
import { answersOf, checkDoc, freezeDoc, money, type Doc, type DocState, type FrozenDoc } from "@yesdoc/core";
import { cents, FormError } from "./draft-form.ts";
import { html } from "./html.ts";

export function canAddWork(doc: Doc, state: DocState) {
  return state.status === "signed" && !!state.signed && !state.change && !doc.form &&
    doc.parts.some(p => p.kind === "lines") && !state.asks.some(a => a.signerId && !a.answered);
}

export function additionalWork(doc: Doc, state: DocState, signed: FrozenDoc, fields: URLSearchParams, key: Uint8Array, agreedCents = signed.totalCents) {
  const description = (fields.get("description") ?? "").trim();
  const amount = (fields.get("amount") ?? "").trim();
  if (!description || description.length > 200 || /[\r\n]/.test(description)) throw new FormError("Describe the extra work in one line of up to 200 characters.");
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(amount)) throw new FormError("Enter a price like 400 or 400.50, before tax.");
  const price = cents(amount, "Price");
  if (price <= 0) throw new FormError("Enter a price above zero. For a discount, use the full editor.");
  const next = structuredClone(doc);
  const lines = next.parts.findLast(p => p.kind === "lines")!;
  const id = "extra-" + (state.lastRev + 1);
  if (next.parts.some(p => p.id === id || (p.kind === "lines" && p.items.some(item => item.id === id)))) {
    throw new FormError("This agreement uses a custom line ID. Add the work in the full editor.");
  }
  lines.items.push({ id, text: description, qty: 1, unitCents: price });
  const { frozen } = freezeDoc(checkDoc(next, state.stepPayments), answersOf(doc, signed), signed.n + 1, undefined, state.stepPayments);
  if (frozen.subtotalCents !== signed.subtotalCents + price) throw new FormError("The original choices need review. Use the full editor.");
  const credited = state.paidCents + state.stepPayments.reduce((sum, payment) =>
    sum + (payment.kind === "refund" ? -payment.amountCents : payment.amountCents), 0);
  // A renewal has added months to the signed total, or an early end has taken payments off it.
  const remaining = frozen.totalCents + agreedCents - signed.totalCents - credited;
  if (remaining < 0) throw new FormError("The payments exceed this total. Review the job before adding work.");
  // Bind the confirmation to what was reviewed, including intervening refunds,
  // withdrawn changes and recipient edits. Never trust a posted price summary.
  const review = createHmac("sha256", key).update(JSON.stringify([
    "priced-extra", doc.id, state.signed!.sealed, state.lastRev, state.payments, description, price, frozen.totalCents, credited, agreedCents,
  ])).digest("hex");
  return { next, description, amount, price, tax: frozen.taxCents - signed.taxCents, total: frozen.totalCents, remaining, credited, review };
}

export function extraPage(doc: Doc, state: DocState, signed: FrozenDoc, fields?: URLSearchParams, result?: ReturnType<typeof additionalWork>, error?: string) {
  const cash = (v: number) => money(v, signed.currency);
  const path = "/business/d/" + doc.id;
  const base = html`<input type="hidden" name="baseRev" value="${state.rev}">`;
  return html`<p><a class="back" href="${path}">← ${doc.title}</a></p>
    <h1>${result ? "Review the change" : "Propose a change"}</h1>
    <section class="card books">
      ${error ? html`<p role="alert" class="notice error">${error}</p>` : ""}
      ${result ? html`
        <h2>${result.description}</h2>
        <dl class="extra-totals">
          <div><dt>Signed total</dt><dd>${cash(signed.totalCents)}</dd></div>
          <div><dt>Extra work</dt><dd>+ ${cash(result.price)}</dd></div>
          ${signed.taxBps || signed.taxBpsHundredths ? html`<div><dt>${signed.taxLabel ?? "Tax"} on extra work</dt><dd>+ ${cash(result.tax)}</dd></div>` : ""}
          <div class="total"><dt>Proposed total</dt><dd>${cash(result.total)}</dd></div>
          ${result.credited ? html`<div><dt>Payments credited</dt><dd>− ${cash(result.credited)}</dd></div>` : ""}
          <div class="total"><dt>Remaining if signed</dt><dd>${cash(result.remaining)}</dd></div>
        </dl>
        <p class="hint">Based on the current selections. Version ${signed.n} remains in effect until everyone signs the change.</p>
        <p>For ${doc.signers.map(s => s.name + " (" + s.email + ")").join(", ")}.</p>
        ${doc.cc?.length ? html`<p>Copy on completion and access to the link for ${doc.cc.map(c => c.email).join(", ")}.</p>` : ""}
        <form method="post" action="${path}/extra">
          ${base}<input type="hidden" name="description" value="${result.description}"><input type="hidden" name="amount" value="${result.amount}">
          <div class="actions"><button name="review" value="${result.review}">Send change order</button><button class="quiet" name="edit" value="1">Edit</button></div>
        </form>` : html`
        <h2>Add extra work</h2>
        <p class="hint">${doc.to.name} signed for ${cash(signed.totalCents)}. Review the new price before sending.</p>
        <form method="post" action="${path}/extra">
          ${base}
          <label class="field"><span>What are you adding?</span><input name="description" maxlength="200" required value="${fields?.get("description")}" placeholder="Paint the hallway trim and two door frames"></label>
          <label class="field"><span>Price before tax (${signed.currency})</span><input name="amount" inputmode="decimal" required value="${fields?.get("amount")}" placeholder="400.00"></label>
          <div class="actions"><button>Review change</button></div>
        </form>`}
    </section>
    ${result ? "" : html`<form action="/business/build" method="post"><input type="hidden" name="from" value="${doc.id}"><button class="quiet">Edit other terms or prices</button></form>`}`;
}
