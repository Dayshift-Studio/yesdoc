import { checkDoc, draftToDoc, type DocInput } from "@yesdoc/core";
import { draftFields, FormError, readDraft, type Fields } from "./draft-form.ts";
import { html } from "./html.ts";

const starters = [
  ["painting", "Interior painting", "Painting labour and materials", "Name the rooms, surfaces, prep work, paint and number of coats."],
  ["flooring", "Flooring", "Flooring supply and installation", "Specify the product, area, floor preparation, trim and removal of existing flooring."],
  ["fence", "Fencing", "Fence materials and installation", "Specify the fence line, length, height, materials, gates and removal of old fencing."],
  ["landscape", "Landscaping", "Landscape installation", "Specify the area, grading, plant quantities, material delivery and cleanup."],
] as const;

function starter(trade?: string | null) {
  return starters.find(([id]) => id === trade) ?? starters[0];
}

export function startQuote(fields: Fields, trade: string | null): Fields {
  const [key, title, work] = starter(trade);
  return { ...fields, trade: key, title: title + " quote", rows: "1", i0_text: work, i0_qty: "1" };
}

const date = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

export function quoteOf(fields: Fields): DocInput {
  const draft = readDraft(fields);
  const { start, finish, balance } = fields;
  const site = fields.site?.trim();
  if (!site || site.length > 200 || !date(start) || !date(finish) || finish! < start!)
    throw new FormError("Enter a job address and valid start and completion dates in order.");
  if (!draft.items.some(item => item.unitCents > 0 && (!item.kind || item.kind === "fixed")))
    throw new FormError("Enter a price for the main work before reviewing the quote.");
  const deposit = fields.deposit?.trim() || "0";
  if (!/^\d{1,2}(?:\.\d{1,2})?$/.test(deposit)) throw new FormError("Use a deposit percentage below 100, or leave it empty.");
  const percent = Math.round(Number(deposit) * 100);
  if (percent && (!date(balance) || balance! < draft.date)) throw new FormError("Enter a valid balance due date on or after the quote date.");
  if (!percent && balance) throw new FormError("For a single payment, leave the schedule blank and describe your payment terms below.");
  const representative = fields.business_signer?.trim();
  if (representative) {
    if (!draft.from.email) throw new FormError("Enter your business email for the second signature.");
    draft.signers.push({ id: "business", name: representative, email: draft.from.email, order: 2 });
  }
  draft.intro = [`Job site: ${site}`, `Start: ${start} · Completion: ${finish}`, draft.intro].filter(Boolean).join("\n");
  const doc = draftToDoc({ ...draft, id: "proposal" });
  if (percent) doc.parts.push({
    id: "job-payments", kind: "schedule", title: "Payment schedule",
    steps: [
      { id: "deposit", text: "Deposit", percent, due: { afterSigning: 0 } },
      { id: "balance", text: "Balance", rest: true, due: { date: balance! } },
    ],
  });
  const { id: _id, ...input } = checkDoc(doc);
  return input;
}

export function tradePage(fields: Fields, problem?: string) {
  const [trade, title, work, tip] = starter(fields.switchTrade ?? fields.trade);
  if (fields.switchTrade) {
    // Replace the starter text only where the sender left it untouched.
    const [, previousTitle, previousWork] = starter(fields.trade);
    fields = { ...fields };
    if (fields.title === previousTitle + " quote") fields.title = title + " quote";
    if (fields.i0_text === previousWork) fields.i0_text = work;
  }
  const edited = fields.edited === "1" || !!problem;
  // Pressing Enter in the form should review the quote, never switch trades.
  return html`<header class="page-head"><div>
      <h1>Quote a job</h1>
      <p class="sub" role="status"><strong data-unsaved${edited ? "" : " hidden"}>Unsaved changes. </strong>Review your quote to save a draft without sending it.</p>
    </div></header>
    <input type="submit" form="trade-quote" hidden value="Review quote">
    <nav class="actions trade-options" aria-label="Job type">${starters.map(([id, name]) => id === trade
      ? html`<span aria-current="page">${name}</span>`
      : html`<button class="link" form="trade-quote" formnovalidate name="switchTrade" value="${id}">${name}</button>`)}</nav>
    <aside class="card books">
      <strong>Working on an Alberta home?</strong>
      <p>Taking payment before completion after an in-person sale away from your premises? Check the <a href="https://www.alberta.ca/prepaid-contracting-licence" target="_blank" rel="noopener noreferrer">prepaid contracting rules</a>. This quote starter does not supply the required cancellation notice.</p>
      <details><summary>Check your contract before sending</summary>
        <p>Confirm licensing and exemptions. For covered work, use your reviewed contract with the prescribed cancellation wording and layout. Check both parties’ details and signatures, work dates, full scope, prices and payment terms.</p>
        <p>Give the customer a completed copy and keep evidence of receipt. Email status alone cannot establish receipt.</p>
        <p><a href="https://www.alberta.ca/system/files/custom_downloaded_images/sa-prepaid-contracting-contract-requirements.pdf" target="_blank" rel="noopener noreferrer">Alberta contract checklist (PDF)</a> · <a href="https://www.alberta.ca/prompt-payment-rules-for-construction-industry" target="_blank" rel="noopener noreferrer">Construction invoice rules</a></p>
      </details>
      <p><a href="/business/upload">Upload your reviewed PDF</a></p>
    </aside>
    ${problem ? html`<p class="notice error" role="alert">${problem}</p>` : ""}
    <form id="trade-quote" action="/business/trades" method="post" class="draft">
      <input type="hidden" name="trade" value="${trade}">
      <input type="hidden" name="edited" value="${edited ? "1" : "0"}">
      <section class="card">
        <h2>${title}</h2>
        <label class="field"><span>Job address</span><input required name="site" maxlength="200" value="${fields.site}"></label>
        <div class="grid">
          <label class="field"><span>Start date</span><input type="date" required name="start" value="${fields.start}"></label>
          <label class="field"><span>Completion date</span><input type="date" required name="finish" value="${fields.finish}"></label>
        </div>
        <p class="hint">${tip} List exclusions and how you’ll approve extras in the terms.</p>
      </section>
      ${draftFields(fields)}
      <section class="card">
        <h2>Payments and signatures</h2>
        <p class="hint">Leave both payment fields empty to invoice separately. With a deposit, record payments on the agreement and download receipts for each one.</p>
        <div class="grid">
          <label class="field"><span>Deposit on signing (%)</span><input name="deposit" inputmode="decimal" value="${fields.deposit}" placeholder="Optional"></label>
          <label class="field"><span>Balance due</span><input name="balance" type="date" value="${fields.balance}"></label>
        </div>
        <label class="field"><span>Who signs for your business? (optional)</span><input name="business_signer" value="${fields.business_signer}"></label>
        <p class="hint">If you add a name, YesDoc asks them to sign at your business email after the client signs.</p>
        <p class="hint">Review the contract requirements above. Include your own terms before sending.</p>
        <p><button>Review quote</button></p>
      </section>
    </form>`;
}
