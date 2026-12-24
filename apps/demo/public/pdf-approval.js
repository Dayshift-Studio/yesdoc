// An optional second use for an uploaded PDF. Keep all edits in this editor
// until the sender requests a proposal. The original never becomes a bill.
import { invoicePrices, rateOf, taxOn } from "./pdf-prices.js";

const amount = cents => (cents / 100).toFixed(2);
function hundredths(value) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return NaN;
  return Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
}

export function approvalEditor(el, items, view, contact) {
  const prices = invoicePrices(items, view);
  const panel = el("section", "card fe-card fe-approval");
  panel.hidden = true;
  const field = (parent, label, value, mode, aria) => {
    const wrap = el("label", "field");
    const input = el(mode === "terms" ? "textarea" : "input");
    if (mode && mode !== "terms") input.inputMode = mode;
    input.value = value ?? "";
    if (aria) input.setAttribute("aria-label", aria);
    wrap.append(el("span", "", label), input);
    parent.append(wrap);
    return input;
  };
  panel.append(el("h2", "", "Work and price"));
  const summary = prices
    ? "The lines add up to the printed total of $" + amount(prices.totalCents) + ". Check them against the PDF."
    : "We couldn’t match the lines to a printed total. Enter the work and price or keep the original PDF.";
  panel.append(el("p", "hint", summary));
  const rows = el("div", "fe-approval-rows");
  const add = el("button", "link small", "+ Add line");
  add.type = "button";
  panel.append(rows, add);
  const currency = el("select");
  currency.setAttribute("aria-label", "Currency");
  currency.append(new Option("Choose currency", ""), new Option("CAD", "CAD"), new Option("USD", "USD"));
  currency.value = prices?.currency ?? "";
  const settings = el("div", "fe-approval-pair");
  const taxName = field(settings, "Tax name", prices?.tax?.label || "Tax");
  const rate = field(settings, "Tax (%)", prices?.tax ? String((prices.tax.bps * 100 + (prices.tax.bpsHundredths || 0)) / 10000) : "0", "decimal");
  const total = el("strong", "fe-native-total");
  total.setAttribute("role", "status");
  const totals = el("div", "fe-native-totals");
  totals.append(currency, total);
  panel.append(settings, totals);
  const client = field(panel, "Client", contact?.name);
  client.placeholder = "Defaults to signer name";
  const terms = field(panel, "Terms to include", "", "terms");
  terms.placeholder = "Copy any terms you want the client to approve.";
  const brand = el("label", "check fe-brand");
  const checkbox = Object.assign(el("input"), { type: "checkbox" });
  brand.append(checkbox, el("span", "", "Use this PDF’s branding for this agreement only"));
  const logoReview = el("div", "fe-logo-review");
  logoReview.hidden = true;
  const confirmLogo = Object.assign(el("input"), { type: "checkbox" });
  let candidate;
  checkbox.addEventListener("change", () => {
    confirmLogo.checked = false;
    logoReview.hidden = !checkbox.checked || !candidate;
  });
  panel.append(brand, logoReview);

  function reviewLogo(logo) {
    const image = el("img");
    image.alt = "Image found in your PDF";
    const label = el("label", "check fe-brand");
    label.append(confirmLogo, el("span", "", "Use this image as my logo"));
    const hint = el("p", "hint", "This image will appear on the agreement and emails. Anyone with its image link can see it. Uncheck PDF branding to skip it.");
    logoReview.replaceChildren(image, label, hint);
    candidate = logo.sha;
    confirmLogo.checked = false;
    confirmLogo.disabled = true;
    logoReview.hidden = !checkbox.checked;
    image.onload = () => {
      confirmLogo.disabled = false;
      confirmLogo.focus();
    };
    image.onerror = () => { hint.textContent = "Image preview unavailable. Uncheck PDF branding to continue."; };
    image.src = logo.src;
    logoReview.scrollIntoView({ block: "center" });
  }

  function addRow(item = {}) {
    const row = el("div", "fe-approval-row");
    const text = field(row, "Description", item.text);
    text.maxLength = 500;
    const pair = el("div", "fe-approval-pair");
    field(pair, "Quantity", item.qty ?? 1, "numeric");
    field(pair, "Unit price", item.unitCents ? amount(item.unitCents) : "", "decimal");
    const remove = el("button", "link small", "Remove");
    remove.type = "button";
    remove.addEventListener("click", () => {
      row.remove();
      update();
    });
    row.append(pair, remove);
    rows.append(row);
    return text;
  }
  function values() {
    const lines = [];
    let subtotal = 0;
    for (const row of rows.children) {
      const [description, quantity, price] = row.querySelectorAll("input");
      const text = description.value.trim();
      const qty = Number(quantity.value);
      const unitCents = hundredths(price.value);
      if (!text || !/^[1-9]\d*$/.test(quantity.value) || !Number.isSafeInteger(unitCents) || unitCents <= 0)
        throw new Error("Check the description, whole quantity and unit price on line " + (lines.length + 1) + ".");
      lines.push({ text, qty, unitCents });
      subtotal += qty * unitCents;
    }
    const percent = /^(\d{1,3})(?:\.(\d{1,4}))?$/.exec((rate.value || "0").trim());
    const tax = percent && rateOf(percent[1], percent[2]);
    const taxed = Boolean(tax && (tax.bps || tax.bpsHundredths));
    if (!tax || tax.bps * 100 + (tax.bpsHundredths || 0) > 1000000 || (taxed && !taxName.value.trim())) throw new Error("Check the tax name and rate.");
    if (!Number.isSafeInteger(subtotal) || !Number.isSafeInteger(subtotal * (tax.bps + 1) + 5000)) throw new Error("Check the amounts on the invoice.");
    const totalCents = subtotal + taxOn(subtotal, tax);
    return {
      pricing: { items: lines, currency: currency.value, totalCents, ...(taxed ? { tax: { label: taxName.value.trim(), ...tax } } : {}) },
      terms: terms.value.trim(), client: client.value.trim(), usePdfBrand: checkbox.checked,
    };
  }
  function update() {
    for (const [i, row] of [...rows.children].entries()) {
      row.querySelectorAll("input").forEach((input, j) => input.setAttribute("aria-label", ["Description", "Quantity", "Unit price"][j] + " " + (i + 1)));
      row.querySelector("button").hidden = rows.childElementCount === 1;
      row.querySelector("button").setAttribute("aria-label", "Remove line " + (i + 1));
    }
    add.hidden = rows.childElementCount >= 200;
    try {
      const { totalCents } = values().pricing;
      total.textContent = (prices && totalCents !== prices.totalCents ? "Revised " : "Total ") + "$" + amount(totalCents);
    } catch {
      total.textContent = "Check prices";
    }
  }
  for (const item of prices?.items ?? [{}]) addRow(item);
  add.addEventListener("click", () => { addRow().focus(); update(); });
  panel.addEventListener("input", update);
  update();
  return { panel, reviewLogo, read() {
    const data = values();
    if (!currency.value) {
      currency.focus();
      throw new Error("Choose the currency shown on this PDF.");
    }
    if (data.usePdfBrand && candidate) {
      if (confirmLogo.disabled || !confirmLogo.checked) {
        confirmLogo.focus();
        throw new Error("Confirm the image or uncheck PDF branding.");
      }
      data.approvedLogo = candidate;
    }
    return data;
  } };
}
