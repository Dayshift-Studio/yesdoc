// The business's form for writing or revising a document. The form's fields
// are plain strings; `readDraft` turns them into a draft, and `fieldsOf`
// turns a draft back into fields for revising. The service checks the draft
// again when it is sent.

import { createHash, randomBytes } from "node:crypto";

import { canonical, draftToDoc, money, rateSays, type Doc, type DocInput, type Draft, type DraftInput, type Item } from "@yesdoc/core";

import { unitWord } from "@yesdoc/schema";

import { html, type Html } from "./html.ts";

export type Fields = Record<string, string>;

export class FormError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FormError";
  }
}

const SPARE_ROWS = 3;
export const MAX_ROWS = 200;

/** "1,250.50", "1 250.50" or "-40" as cents. A comma or space only ever groups
 * thousands: "3,20" could be 3.20 or 320, so it is refused, never guessed. */
export function cents(text: string, what: string): number {
  const clean = text.trim().replace(/^(-?)\s*\$\s*(-?)/, "$1$2").replace(/\s*\$$/, "");
  const match = /^(-?)(\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?:\s\d{3})+)(?:\.(\d{1,2}))?$/.exec(clean);
  if (!match) throw new FormError(`${what} must be an amount like 1250 or 1,250.50, with a period before the cents`);
  const value = Number(match[2]!.replace(/[,\s]/g, "")) * 100 + Number((match[3] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(value)) throw new FormError(`${what} is too large`);
  return match[1] ? -value : value;
}

function whole(text: string, what: string): number {
  if (!/^\d+$/.test(text.trim())) throw new FormError(`${what} must be a whole number`);
  return Number(text.trim());
}

export function dollars(value: number): string {
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** Names one filled-in editor, so sending it twice makes one agreement. */
export const SEND_ID = /^[a-f0-9]{32}$/;
export const newSendId = () => randomBytes(16).toString("hex");

export function rowCount(fields: Fields): number {
  const rows = Number(fields.rows);
  return Number.isInteger(rows) && rows > 0 ? Math.min(rows, MAX_ROWS) : SPARE_ROWS + 1;
}

/** Turns the form's fields into a draft. Rows with no text are skipped. */
export function readDraft(fields: Fields): DraftInput {
  const get = (name: string) => (fields[name] ?? "").trim();
  const optional = (name: string) => get(name) || undefined;

  // The same submission sent twice must read as the same document, line ids included.
  const newLineId = (row: number) => `l${SEND_ID.test(get("sendId")) ? createHash("sha256").update(`line:${get("sendId")}:${row}`).digest("hex").slice(0, 16) : randomBytes(8).toString("hex")}`;

  const currency = (get("currency") || "CAD").toUpperCase();
  const items: Item[] = [];
  for (let k = 0; k < rowCount(fields); k++) {
    const text = get(`i${k}_text`);
    if (!text) continue;
    const label = `Line "${text.slice(0, 40)}"`;
    const kind = get(`i${k}_kind`) || "fixed";
    if (kind !== "fixed" && kind !== "optional" && kind !== "choice") throw new FormError(`${label}: pick a kind`);
    const asked = get(`i${k}_qty`) || "1";
    const part = /^\d{0,6}\.\d{1,2}$/.test(asked) && Number(asked) % 1 !== 0 && !get(`i${k}_min`) && !get(`i${k}_max`);
    const item: Item = {
      id: get(`i${k}_id`) || newLineId(k),
      text,
      qty: part ? 1 : whole(asked.replace(/\.0+$/, ""), `${label}: quantity`),
      unitCents: cents(get(`i${k}_price`) || "0", `${label}: price`),
    };
    const unit = get(`i${k}_unit`);
    if (part) {
      // Quantities are whole numbers. 2.5 hours at $60.00 is one line of $150.00 that says how it was worked out.
      const count = Number(asked);
      item.text = `${text} (${count}${unit ? ` ${unitWord(2, unit)}` : ""} at ${money(item.unitCents, currency)} each)`;
      item.unitCents = Math.round((item.unitCents * Math.round(count * 100)) / 100);
    } else if (unit) item.unit = unit;
    if (kind !== "fixed") {
      item.kind = kind;
      item.on = fields[`i${k}_on`] === "1";
    }
    if (kind === "choice") {
      item.group = get(`i${k}_group`);
      if (!item.group) throw new FormError(`${label}: a choice needs a group name, shared by the lines the reader picks between`);
    }
    const min = get(`i${k}_min`);
    const max = get(`i${k}_max`);
    if (min || max) {
      if (!min || !max) throw new FormError(`${label}: set both the least and the most the reader may pick, or neither`);
      const range = { min: whole(min, `${label}: least`), max: whole(max, `${label}: most`) };
      if (range.min > range.max) throw new FormError(`${label}: the least is more than the most`);
      if (item.qty < range.min || item.qty > range.max) throw new FormError(`${label}: the quantity must be between the least and the most`);
      item.qtyRange = range;
    }
    items.push(item);
  }
  if (items.length === 0) throw new FormError("Add at least one line.");

  const tax = /^(\d{1,2})(?:\.(\d{1,4}))?$/.exec(get("tax") || "0");
  if (!tax) throw new FormError("Tax must be a percentage like 5, 9.75 or 14.975");
  const notices = (fields.notices ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const party = (prefix: string) => {
    const out: { name: string; address?: string; email?: string; phone?: string } = { name: get(`${prefix}_name`) };
    for (const key of ["address", "email", "phone"] as const) {
      const value = optional(`${prefix}_${key}`);
      if (value) out[key] = value;
    }
    return out;
  };

  const draft: DraftInput = {
    title: get("title"),
    from: party("from"),
    to: party("to"),
    date: get("date"),
    items,
    taxBps: Number(tax[1]) * 100 + Number((tax[2] ?? "").padEnd(4, "0").slice(0, 2)),
    ...(Number((tax[2] ?? "").slice(2).padEnd(2, "0")) ? { taxBpsHundredths: Number(tax[2]!.slice(2).padEnd(2, "0")) } : {}),
    currency,
    signers: [{ id: "s1", name: get("signer_name") || get("to_name"), email: get("signer_email") }],
  };
  const intro = optional("intro");
  if (intro) draft.intro = intro;
  const taxLabel = optional("tax_label");
  if (taxLabel) draft.taxLabel = taxLabel;
  const taxNumber = optional("tax_number");
  if (taxNumber) draft.taxNumber = taxNumber;
  const terms = optional("terms");
  if (terms) draft.terms = terms;
  if (notices.length) draft.notices = notices;
  return draft;
}

/** A draft as form fields, for revising. */
export function fieldsOf(draft: Draft | DraftInput): Fields {
  const fields: Fields = {
    title: draft.title,
    date: draft.date,
    from_name: draft.from.name,
    from_address: draft.from.address ?? "",
    from_email: draft.from.email ?? "",
    from_phone: draft.from.phone ?? "",
    to_name: draft.to.name,
    to_address: draft.to.address ?? "",
    signer_name: draft.signers[0]?.name ?? "",
    signer_email: draft.signers[0]?.email ?? "",
    intro: draft.intro ?? "",
    tax: rateSays({ bps: draft.taxBps, bpsHundredths: draft.taxBpsHundredths }).slice(0, -1),
    tax_label: draft.taxLabel ?? "",
    tax_number: draft.taxNumber ?? "",
    currency: draft.currency,
    terms: draft.terms ?? "",
    notices: (draft.notices ?? []).join("\n"),
    rows: String(draft.items.length + SPARE_ROWS),
  };
  for (const [k, item] of draft.items.entries()) {
    fields[`i${k}_id`] = item.id;
    fields[`i${k}_text`] = item.text;
    fields[`i${k}_qty`] = String(item.qty);
    fields[`i${k}_unit`] = item.unit ?? "";
    fields[`i${k}_price`] = dollars(item.unitCents);
    fields[`i${k}_kind`] = item.kind ?? "fixed";
    fields[`i${k}_group`] = item.group ?? "";
    if (item.on) fields[`i${k}_on`] = "1";
    if (item.qtyRange) {
      fields[`i${k}_min`] = String(item.qtyRange.min);
      fields[`i${k}_max`] = String(item.qtyRange.max);
    }
  }
  return fields;
}

/** A filled-in example, so the form is not a blank page. */
export function sampleFields(today: string): Fields {
  return fieldsOf({
    title: "Website refresh proposal",
    from: { name: "Dayshift Studio", email: "hello@example.com" },
    to: { name: "Northwind Plumbing", address: "12 Lakeshore Drive" },
    date: today,
    intro: "Thanks for the walk-through. Here is what we'd build, with a couple of choices for you to make.",
    items: [
      { id: "design", text: "Design and build, five pages", qty: 1, unitCents: 320000 },
      { id: "host-basic", text: "Hosting, basic", qty: 12, unit: "months", unitCents: 2500, kind: "choice", group: "Hosting", on: true },
      { id: "host-managed", text: "Hosting, managed with updates", qty: 12, unit: "months", unitCents: 6000, kind: "choice", group: "Hosting" },
      { id: "booking", text: "Online booking form", qty: 1, unitCents: 45000, kind: "optional" },
      { id: "photos", text: "Photo session", qty: 2, unit: "hours", unitCents: 15000, kind: "optional", on: true, qtyRange: { min: 1, max: 6 } },
    ],
    taxBps: 500,
    taxLabel: "GST",
    currency: "CAD",
    terms: "Half is due on signing and the rest at launch. This proposal is good for 30 days.",
    signers: [{ id: "s1", name: "Sam Rivera", email: "sam@example.com" }],
  });
}

export function input(fields: Fields, name: string, label: string, options: { type?: string; required?: boolean; hint?: string; placeholder?: string } = {}): Html {
  return html`<label class="field">
    <span>${label}</span>
    <input name="${name}" type="${options.type ?? "text"}" value="${fields[name] ?? ""}" placeholder="${options.placeholder ?? ""}" ${options.required ? html`required` : ""}>
    ${options.hint ? html`<small>${options.hint}</small>` : ""}
  </label>`;
}

export function area(fields: Fields, name: string, label: string, hint?: string): Html {
  return html`<label class="field">
    <span>${label}</span>
    <textarea name="${name}" rows="3">${fields[name] ?? ""}</textarea>
    ${hint ? html`<small>${hint}</small>` : ""}
  </label>`;
}

export function lineRow(fields: Fields, k: number, layout: "proposal" | "quote" = "proposal"): Html {
  const kind = fields[`i${k}_kind`] ?? "fixed";
  const hasRange = Boolean(fields[`i${k}_min`] || fields[`i${k}_max`]);
  const option = (value: string, label: string) => html`<option value="${value}" ${kind === value ? html`selected` : ""}>${label}</option>`;
  const choices = html`<label class="field kind"><span>The client</span>
      <select name="i${k}_kind" data-line-kind>
        ${option("fixed", "can't change it")}
        ${option("optional", "can tick it on or off")}
        ${option("choice", "picks one of a group")}
      </select>
    </label>
    <label class="field unit" data-line-group><span>Group</span><input name="i${k}_group" value="${fields[`i${k}_group`] ?? ""}" placeholder="for choices"></label>
    <label class="check" data-line-on><input type="checkbox" name="i${k}_on" value="1" ${fields[`i${k}_on`] === "1" ? html`checked` : ""}> Starts on</label>
    <details class="line-range"${hasRange ? html` open` : ""}>
      <summary>Let the client change quantity</summary>
      <div class="line-range-fields">
        <label class="field num"><span>Least</span><input name="i${k}_min" inputmode="numeric" value="${fields[`i${k}_min`] ?? ""}"></label>
        <label class="field num"><span>Most</span><input name="i${k}_max" inputmode="numeric" value="${fields[`i${k}_max`] ?? ""}"></label>
      </div>
    </details>`;
  const quote = layout === "quote";
  return html`<fieldset class="line" data-line-row>
    <legend>Line ${k + 1}</legend>
    <input type="hidden" name="i${k}_id" value="${fields[`i${k}_id`] ?? ""}">
    <label class="field grow"><span>${quote ? "Description" : "What"}</span><input name="i${k}_text" value="${fields[`i${k}_text`] ?? ""}" placeholder="${quote && !k ? "e.g. Replace 80 ft of cedar fence" : ""}"></label>
    <label class="field num"><span>Quantity</span><input name="i${k}_qty" inputmode="decimal" value="${fields[`i${k}_qty`] ?? ""}" placeholder="1"></label>
    <label class="field unit"><span>Unit</span><input name="i${k}_unit" value="${fields[`i${k}_unit`] ?? ""}" placeholder="${quote ? "e.g. ft" : "hours"}"></label>
    <label class="field num"><span>Price each</span><input name="i${k}_price" inputmode="decimal" value="${fields[`i${k}_price`] ?? ""}" placeholder="0.00"></label>
    ${quote ? html`<details class="quote-choices"${kind !== "fixed" || hasRange ? html` open` : ""}>
      <summary>Client choices</summary>
      <div class="grid">${choices}</div>
    </details>` : choices}
  </fieldset>`;
}

export function businessFields(fields: Fields): Html {
  return html`<div class="grid">
    ${input(fields, "from_name", "Your business", { required: true })}
    ${input(fields, "from_email", "Email shown to signers (optional)", { type: "email" })}
    ${input(fields, "from_phone", "Your phone")}
    ${input(fields, "from_address", "Your address")}
  </div>`;
}

export function taxFields(fields: Fields): Html {
  return html`<div class="grid">
    ${input(fields, "tax", "Tax, in percent", { placeholder: "5" })}
    ${input(fields, "tax_label", "Tax name", { placeholder: "GST" })}
    ${input(fields, "tax_number", "Tax registration number")}
    ${input(fields, "currency", "Currency", { placeholder: "CAD" })}
  </div>`;
}

export function termsFields(fields: Fields, hint?: string): Html {
  return html`${area(fields, "terms", "Terms", hint)}
    ${area(fields, "notices", "Notices", "Add any notices your agreement needs, one per line. They’ll appear in the signed PDF.")}`;
}

/** The form's fields, without the <form> around them. */
export function draftFields(fields: Fields): Html {
  const rows = rowCount(fields);
  return html`
    <section class="card">
      <h2>The document</h2>
      <div class="grid">
        ${input(fields, "title", "Title", { required: true, placeholder: "Website refresh proposal" })}
        ${input(fields, "date", "Date", { type: "date", required: true })}
      </div>
      ${area(fields, "intro", "Opening note")}
    </section>

    <section class="card">
      <h2>From and to</h2>
      ${businessFields(fields)}
      <div class="grid">
        ${input(fields, "to_name", "Client", { required: true })}
        ${input(fields, "to_address", "Client address")}
        ${input(fields, "signer_name", "Who signs", { hint: "Leave empty if it is the client's name." })}
        ${input(fields, "signer_email", "Signer's email", { type: "email", required: true, hint: "The one-time code goes here. The signer can't change it." })}
      </div>
    </section>

    <section class="card">
      <h2>Lines</h2>
      <p class="hint">Lines left empty are skipped. Give the lines of one choice the same group name. Set a least and a most to let the reader change a quantity.</p>
      <input type="hidden" name="rows" value="${rows}">
      ${Array.from({ length: rows }, (_, k) => lineRow(fields, k))}
      <p><button class="quiet" name="more" value="1" formnovalidate>Add more lines</button></p>
    </section>

    <section class="card">
      <h2>Totals and terms</h2>
      ${taxFields(fields)}
      ${termsFields(fields)}
    </section>`;
}

/** The proposal a document of parts came from, when the form could have
 * written it: an opening note, one set of lines, terms, then notices. Any
 * other document is revised as parts instead. */
export function docToDraft(doc: Doc): DraftInput | undefined {
  const parts = [...doc.parts];
  const draft: DraftInput = {
    title: doc.title,
    from: doc.from,
    to: doc.to,
    date: doc.date,
    items: [],
    taxBps: doc.tax?.bps ?? 0,
    ...(doc.tax?.bpsHundredths ? { taxBpsHundredths: doc.tax.bpsHundredths } : {}),
    currency: doc.currency,
    signers: doc.signers,
  };
  if (doc.tax?.label) draft.taxLabel = doc.tax.label;
  if (doc.tax?.number) draft.taxNumber = doc.tax.number;
  if (parts[0]?.kind === "text") draft.intro = (parts.shift() as { text: string }).text;
  const lines = parts.shift();
  if (lines?.kind !== "lines" || lines.title) return undefined;
  draft.items = lines.items;
  if (parts[0]?.kind === "heading" && parts[0].text === "Terms" && parts[1]?.kind === "text") {
    draft.terms = parts[1].text;
    parts.splice(0, 2);
  }
  if (parts.some((part) => part.kind !== "notice" || part.text.includes("\n"))) return undefined;
  if (parts.length) draft.notices = parts.map((part) => (part as { text: string }).text);
  // A familiar layout may still carry multiple signers, line features or conditions.
  // Use the form only if submitting it unedited preserves the whole document.
  const { brand: _hostBrand, ...original } = doc;
  try {
    const rebuilt = draftToDoc({ ...readDraft(fieldsOf(draft)), id: doc.id });
    return canonical(rebuilt) === canonical(original) ? draft : undefined;
  } catch (error) {
    if (!(error instanceof FormError)) throw error;
    return undefined;
  }
}

/** A filled-in document of parts, with a question, fields and a statement to
 * tick: the kinds of part the proposal form has no boxes for. */
export function sampleDoc(today: string): DocInput {
  return {
    yesdoc: 1,
    title: "Listing proposal: 12 Elm Street",
    from: { name: "Dana Okafor Realty", email: "dana@example.com" },
    to: { name: "Sam Rivera", address: "12 Elm Street" },
    date: today,
    currency: "CAD",
    tax: { bps: 500, label: "GST" },
    parts: [
      { kind: "text", id: "intro", text: "Thanks for showing me the house. Here is how I would bring it to market. Pick what suits you and fill in the few things I need from you." },
      { kind: "heading", id: "h-marketing", text: "Marketing" },
      {
        kind: "lines",
        id: "marketing",
        items: [
          { id: "photos", text: "Professional photography", qty: 1, unitCents: 45000 },
          { id: "pkg-standard", text: "Standard listing package", qty: 1, unitCents: 0, kind: "choice", group: "Package", on: true, features: ["Listed on MLS and my site", "Lawn sign", "Weekly showing report"] },
          {
            id: "pkg-premium",
            text: "Premium package with video and a floor plan",
            qty: 1,
            unitCents: 120000,
            kind: "choice",
            group: "Package",
            features: ["Everything in Standard", "Walk-through video", "Measured floor plan", "Paid social ads for two weeks"],
          },
          { id: "staging", text: "Staging", qty: 2, unit: "rooms", unitCents: 30000, kind: "optional", qtyRange: { min: 1, max: 6 } },
        ],
      },
      { kind: "heading", id: "h-you", text: "What I need from you" },
      {
        kind: "choice",
        id: "open-house",
        ask: "Would you like an open house in the first week?",
        options: [
          { id: "yes", text: "Yes, on the first weekend" },
          { id: "no", text: "No open house" },
        ],
      },
      { kind: "text", id: "open-house-plan", text: "I'll put up signs on the Thursday before and send you a checklist for the morning of.", when: { choice: "open-house", is: "yes" } },
      { kind: "field", id: "list-date", ask: "What day would you like to list?", type: "date", min: today },
      { kind: "field", id: "keys", ask: "How many keys can you leave with me?", type: "number", min: 1, max: 5 },
      { kind: "field", id: "notes", ask: "Anything I should know about the house?", type: "text", required: false, maxLength: 500 },
      { kind: "heading", id: "h-terms", text: "Terms" },
      { kind: "text", id: "terms", text: "Marketing costs are billed when the listing goes live. This proposal is good for 30 days." },
      { kind: "acknowledge", id: "ack-costs", text: "I understand the marketing costs are due whether or not the house sells." },
    ],
    signers: [{ id: "s1", name: "Sam Rivera", email: "sam@example.com" }],
  };
}

/** Made-up clients for a preview of the business's own look. None is the sample's Sam Rivera, so a swap always shows. */
const SAMPLE_CLIENTS = ["Jordan Avery", "Riley Chen", "Morgan Patel", "Casey Novak"];

/** A document with its client and signers swapped for made-up ones, wherever their names appear, so a
 * preview of the business's look never reads as if a real person (or the owner) is the one to sign. */
export function withSampleClients<T extends { from: { name: string }; to: { name: string }; signers: { name: string; email: string }[] }>(doc: T): T {
  const swaps = new Map<string, string>();
  const add = (name: string) => {
    const said = name.trim();
    if (said && said !== "…" && !swaps.has(said)) swaps.set(said, SAMPLE_CLIENTS[swaps.size % SAMPLE_CLIENTS.length]!);
  };
  doc.signers.forEach((signer) => add(signer.name));
  add(doc.to.name);
  if (!swaps.size) return doc;
  // Longest first, so "Zach Moir" goes before a lone "Zach".
  const names = [...swaps.keys()].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}])`, "gu");
  const swap = (value: unknown): unknown =>
    typeof value === "string"
      ? value.replace(pattern, (name) => swaps.get(name) ?? name)
      : Array.isArray(value)
        ? value.map(swap)
        : value && typeof value === "object"
          ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, swap(inner)]))
          : value;
  // The sender's own name stays: it is their letterhead, even when they sent the agreement to themselves.
  const swapped = { ...(swap(doc) as T), from: doc.from };
  return {
    ...swapped,
    to: { ...swapped.to, ...("email" in swapped.to ? { email: "client@example.com" } : {}) },
    signers: swapped.signers.map((signer, i) => ({ ...signer, email: `client${i ? i + 1 : ""}@example.com` })),
  };
}
