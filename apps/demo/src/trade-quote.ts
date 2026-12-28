import { checkDoc, draftToDoc, type DocInput } from "@yesdoc/core";
import { area, businessFields, FormError, input, lineRow, readDraft, rowCount, taxFields, termsFields, type Fields } from "./draft-form.ts";
import { html } from "./html.ts";

const starters = [
  ["job", "Job", "", ""],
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
  // The shared draft parser skips blank lines. A price by itself is work
  // the sender started entering, so do not silently drop it from the quote.
  for (let i = 0; i < rowCount(fields); i++) {
    if (fields[`i${i}_price`]?.trim() && !fields[`i${i}_text`]?.trim())
      throw new FormError(`Describe the work on line ${i + 1} or clear its price.`);
  }
  const draft = readDraft(fields);
  for (const item of draft.items)
    if (item.qty === 0) throw new FormError(`Line "${item.text.slice(0, 40)}": enter a quantity above 0, or clear the line.`);
  const { start, finish, balance } = fields;
  const site = fields.site?.trim();
  if (!site || site.length > 200 || !date(start) || !date(finish) || finish! < start!)
    throw new FormError("Enter a job address and valid start and completion dates in order.");
  if (start! < draft.date) throw new FormError("The start date is before the quote date. Check the year, or change the quote date.");
  if (!draft.items.some(item => item.unitCents > 0 && (!item.kind || item.kind === "fixed")))
    throw new FormError("Enter a price for the main work before reviewing the quote.");
  const deposit = fields.deposit?.trim() || "0";
  if (!/^\d{1,2}(?:\.\d{1,2})?$/.test(deposit)) throw new FormError("Use a deposit percentage below 100, or leave it empty.");
  const percent = Math.round(Number(deposit) * 100);
  if (percent && (!date(balance) || balance! < draft.date)) throw new FormError("Enter a valid balance due date on or after the quote date.");
  if (!percent && balance) throw new FormError("Enter a deposit percentage or clear the balance due date. For a single payment, use Terms and notices.");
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
  const rows = rowCount(fields);
  const expand = (...names: string[]) => names.some(name => fields[name]) ? html` open` : "";
  // Enter submits this unnamed button. The double-submit guard mirrors named buttons.
  return html`<header class="page-head"><div>
      <h1>Quote a job</h1>
      <p class="sub" role="status"><strong data-unsaved${edited ? "" : " hidden"}>Unsaved changes. </strong>Review saves a draft without sending it.</p>
    </div></header>
    ${problem ? html`<p class="notice error" role="alert">${problem}</p>` : ""}
    <form id="trade-quote" action="/business/trades" method="post" class="draft">
      <button type="submit" hidden>Review quote</button>
      <input type="hidden" name="trade" value="${trade}">
      <input type="hidden" name="edited" value="${edited ? "1" : "0"}">
      <section class="card quote-work">
        <h2>Work and price</h2>
        <details class="quote-examples">
          <summary>Examples</summary>
          <div class="actions">${starters.map(([id, name]) => {
            const label = id === "job" ? "General" : name;
            return id === trade
              ? html`<span aria-current="true">${label}</span>`
              : html`<button class="quiet" formnovalidate name="switchTrade" value="${id}">${label}</button>`;
          })}</div>
        </details>
        ${tip ? html`<p class="hint">${tip}</p>` : ""}
        <input type="hidden" name="rows" value="${rows}">
        ${Array.from({ length: rows }, (_, k) => lineRow(fields, k, "quote"))}
        <button class="quiet" name="more" value="1" formnovalidate>Add more lines</button>
      </section>
      <section class="card">
        <h2>Client and job site</h2>
        <div class="grid">
          ${input(fields, "to_name", "Client name", { required: true })}
          ${input(fields, "signer_email", "Signer’s email", { type: "email", required: true })}
        </div>
        <label class="field"><span>Job address</span><input required name="site" maxlength="200" value="${fields.site}"></label>
        <div class="grid">
          ${input(fields, "start", "Start date", { type: "date", required: true })}
          ${input(fields, "finish", "Completion date", { type: "date", required: true })}
        </div>
        <details${expand("to_address", "signer_name")}>
          <summary>Client address or different signer</summary>
          <div class="grid">
            ${input(fields, "to_address", "Client address")}
            ${input(fields, "signer_name", "Signer’s name", { hint: "Leave blank if the client signs." })}
          </div>
        </details>
      </section>
      <section class="card quote-settings">
        <details${!fields.from_name || problem ? html` open` : ""}>
          <summary>Your business and tax</summary>
          ${businessFields(fields)}
          ${taxFields(fields)}
        </details>
        <details${!fields.date || fields.title !== title + " quote" || fields.intro ? html` open` : ""}>
          <summary>Quote title, date and opening note</summary>
          <div class="grid">
            ${input(fields, "title", "Title", { required: true })}
            ${input(fields, "date", "Quote date", { type: "date", required: true })}
          </div>
          ${area(fields, "intro", "Opening note")}
        </details>
        <details${expand("deposit", "balance")}>
          <summary>Deposit and balance</summary>
          <div class="grid">
            <label class="field"><span>Deposit on signing (%)</span><input name="deposit" inputmode="decimal" value="${fields.deposit}" placeholder="25"></label>
            ${input(fields, "balance", "Balance due", { type: "date" })}
          </div>
          <p class="hint">Leave both blank to invoice separately.</p>
        </details>
        <details${expand("terms", "notices")}>
          <summary>Terms and notices</summary>
          ${termsFields(fields, "Include any exclusions and how you’ll agree on extra work.")}
          <details class="hint">
            <summary>Notices for Alberta home projects</summary>
            <p>Some contracts require a cancellation notice with specific wording and placement. YesDoc doesn’t add one automatically or check whether it applies.</p>
            <p><a href="https://www.alberta.ca/system/files/custom_downloaded_images/sa-prepaid-contracting-contract-requirements.pdf" target="_blank" rel="noopener noreferrer">Alberta contract checklist (PDF)</a> · <a href="https://www.alberta.ca/prepaid-contracting-licence" target="_blank" rel="noopener noreferrer">Prepaid contracting rules</a></p>
          </details>
        </details>
        <details${expand("business_signer")}>
          <summary>Business signature</summary>
          ${input(fields, "business_signer", "Who signs for your business?", { hint: "If you add a name, YesDoc requests a signature at your business email after the client signs." })}
        </details>
      </section>
      <button class="quote-review">Review quote</button>
    </form>`;
}
