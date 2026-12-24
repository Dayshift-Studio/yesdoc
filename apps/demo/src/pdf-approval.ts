import { checkDoc, draftToDoc, previewDoc, YesdocError, type DocInput } from "@yesdoc/core";
import { FormError, MAX_ROWS } from "./draft-form.ts";

function record(value: unknown, keys: string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key)))
    throw new FormError(`Check ${label} before reviewing the agreement.`);
  return value as Record<string, unknown>;
}

function text(value: unknown, label: string, max: number, optional = false): string {
  if (value === undefined && optional) return "";
  if (typeof value !== "string" || (!optional && !value.trim()) || value.trim().length > max)
    throw new FormError(`Enter ${label} as text of up to ${max} characters.`);
  return value.trim();
}

function positive(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
    throw new FormError(`Check ${label}. It must be a positive whole number.`);
  return value;
}

// Form Studio normally shortens long names and drops empty rows. For an
// approval, only accept edits that make it through to the review unchanged.
// checkDoc still owns address syntax, recipient limits and duplicate checks.
function checkIdentities(data: Record<string, unknown>, base: DocInput) {
  const title = data.title === undefined ? data.formName : data.title;
  if (title !== undefined) text(title, "the agreement title", 200);
  if (data.fromName !== undefined) text(data.fromName, "your business name", 120);
  text(data.fromEmail, "your email", 254, true);
  text(data.expiresAt, "the expiry", 64, true);

  for (const key of ["signers", "cc"] as const) {
    const raw = data[key];
    if (raw === undefined) continue;
    const signing = key === "signers";
    const kept = base[key] ?? [];
    if (!Array.isArray(raw) || (signing && !raw.length) || raw.length !== kept.length)
      throw new FormError(signing ? "Enter a name and email for every signer." : "Enter an email for everyone receiving a copy.");
    for (const [i, person] of kept.entries()) {
      const label = (signing ? "signer " : "copy recipient ") + (i + 1);
      const row = record(raw[i], signing ? ["id", "name", "email", "order"] : ["name", "email"], label);
      if (text(row.name, `the name for ${label}`, 120, !signing) !== (person.name ?? "") ||
          text(row.email, `the email for ${label}`, 254) !== person.email)
        throw new FormError(`Check the name and email for ${label}.`);
      if (signing && ((row.id !== undefined && row.id !== base.signers[i]!.id) || row.order !== base.signers[i]!.order))
        throw new FormError(`Check the signing order for ${label}.`);
    }
  }
}

/** Build a separate priced agreement. The original PDF and its spots, fills
 * and boilerplate do not become part of what the customer is approving. */
export function pdfApproval(data: Record<string, unknown>, base: DocInput): DocInput {
  checkIdentities(data, base);
  const pricing = record(data.pricing, ["currency", "items", "tax", "totalCents"], "the prices");
  if (pricing.currency !== "CAD" && pricing.currency !== "USD") throw new FormError("Choose CAD or USD.");
  const total = positive(pricing.totalCents, "the total in cents");
  if (!Array.isArray(pricing.items) || !pricing.items.length || pricing.items.length > MAX_ROWS)
    throw new FormError(`Include between 1 and ${MAX_ROWS} priced lines.`);

  let subtotal = 0;
  const items = Array.from(pricing.items, (value, i) => {
    const line = `line ${i + 1}`;
    const item = record(value, ["text", "qty", "unitCents"], line);
    const qty = positive(item.qty, `the quantity on ${line}`);
    const unitCents = positive(item.unitCents, `the unit price in cents on ${line}`);
    subtotal += qty * unitCents;
    if (!Number.isSafeInteger(subtotal)) throw new FormError(`The amount on ${line} makes the subtotal too large.`);
    return { id: `item-${i + 1}`, text: text(item.text, `a description for ${line}`, 500), qty, unitCents };
  });
  let taxBps = 0, taxBpsHundredths = 0, taxLabel;
  if (pricing.tax !== undefined) {
    const tax = record(pricing.tax, ["label", "bps", "bpsHundredths"], "the tax");
    taxLabel = text(tax.label, "the tax name", 32);
    const fine = tax.bpsHundredths ?? 0;
    if (typeof tax.bps !== "number" || !Number.isSafeInteger(tax.bps) || tax.bps < 0 || tax.bps > 10000 ||
        typeof fine !== "number" || !Number.isSafeInteger(fine) || fine < 0 || fine > 99 || (fine && tax.bps === 10000))
      throw new FormError("Enter a tax rate from 0 to 100% with at most four decimal places.");
    taxBps = tax.bps;
    taxBpsHundredths = fine;
    // The numerator must stay exact before the core rounds tax to the cent.
    if (!Number.isSafeInteger(subtotal * (taxBps + 1) + 5000)) throw new FormError("The subtotal is too large to calculate tax safely.");
  }

  const doc = draftToDoc({
    id: "approval", title: base.title, from: base.from, date: base.date, signers: base.signers,
    to: { ...base.to, name: text(data.client, "the client name", 500, true) || base.to.name },
    intro: text(data.note, "the note", 2000, true), terms: text(data.terms, "the terms", 20000, true),
    currency: pricing.currency, items, taxBps, taxBpsHundredths, taxLabel,
  });
  if (base.cc) doc.cc = base.cc;
  if (base.expiresAt) doc.expiresAt = base.expiresAt;
  try {
    checkDoc(doc);
  } catch (error) {
    if (error instanceof YesdocError) throw new FormError(error.message);
    throw error;
  }
  if (previewDoc(doc).shown.totalCents !== total)
    throw new FormError("The lines and tax do not match the total. Review the prices before continuing.");
  const { id: _id, ...input } = doc;
  return input;
}
