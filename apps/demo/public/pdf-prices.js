// Only suggest a table we can reproduce exactly. The caller checks that the
// document has one unrotated page. A failed read leaves the PDF flow alone.
function pageLines(items, view) {
  if (!Array.isArray(items) || items.length > 3000 || view?.length !== 4) return [];
  const [left, bottom, right, top] = view;
  const parts = [];
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const [a, b, c, d, x, y] = item.transform || [];
    if (!(a > 0 && d > 0 && Math.abs(b) < .1 && Math.abs(c) < .1 &&
      x >= left && x + item.width <= right + 1 && y >= bottom && y <= top && item.width > 0 && item.height >= 5)) return [];
    if (item.str.length > 500 || /[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/.test(item.str)) return [];
    parts.push({ x, y, text: item.str, end: x + item.width });
  }
  parts.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (let i = 0; i < parts.length;) {
    const row = [parts[i++]];
    while (i < parts.length && row[0].y - parts[i].y < 2.5) row.push(parts[i++]);
    let line = "", end = left;
    for (const part of row.sort((a, b) => a.x - b.x)) {
      if (part.x < end - 2) return [];
      line += (part.x > end + 1.5 ? " " : "") + part.text;
      end = part.end;
    }
    if (line.length > 600) return [];
    lines.push(line.replace(/\s+/g, " ").trim());
  }
  return lines;
}

function cents(value) {
  const match = /^\$?(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d\d))?$/.exec(value);
  if (!match) return null;
  const amount = Number(match[1].replace(/,/g, "")) * 100 + Number(match[2] || 0);
  return Number.isSafeInteger(amount) ? amount : null;
}

const header = /^(?:item(?: description)?|description|service|product|work) (?:(qty\.?|quantity) (?:unit price|unit cost|price|rate) )?(?:amount|price|(?:line )?total)$/i;
const taxRate = /^(GST|HST|sales tax|tax):? (?:@ )?\(?(\d{1,2})(?:\.(\d{1,4}))?%\)?$/i;
const taxWords = /\b(?:tax(?:es)?|GST|HST|PST|QST|VAT)\b/i;
const settlement = /\b(?:deposits?|(?:pre)?payments?|(?:pre)?paid|balances?|credits?|discounts?|refunds?|retainers?|amount due|partial|install?ments?)\b/i;
const total = /^(?:(?:grand|invoice|estimate|quote) )?total(?: amount)?$/i;
const currencies = new Set(Intl.supportedValuesOf?.("currency"));

/** A rate as the agreement holds it: 14.975% is bps 1497 with bpsHundredths 50. */
export function rateOf(whole, decimals = "") {
  const places = decimals.padEnd(4, "0"), fine = Number(places.slice(2));
  return { bps: Number(whole) * 100 + Number(places.slice(0, 2)), ...(fine ? { bpsHundredths: fine } : {}) };
}
/** Rounded half up to the cent, as the agreement works it out. */
export const taxOn = (net, tax) => Number((BigInt(net) * BigInt(tax.bps * 100 + (tax.bpsHundredths || 0)) + 500000n) / 1000000n);

export function invoicePrices(items, view) {
  const lines = pageLines(items, view);
  const text = lines.join("\n");
  if (!text || settlement.test(text) || /(?!\$)\p{Sc}/u.test(text) || !currencies.size) return null;
  // An unqualified $ isn't a currency choice. Ignore ordinary words that
  // happen to be ISO codes ("Bob", "All") outside monetary contexts.
  const result = { items: [], totalCents: 0 };
  const codes = new Set();
  let columns, subtotal = 0, subtotalSeen = false, taxCents = 0;
  for (const raw of lines) {
    const line = raw.replace(/\b([a-z]{1,3})(?=\$)|\(?\b([a-z]{3})\b\)?(?= *(?:$|\$|\d))/gi, (word, prefix, tag) => {
      const code = (prefix || tag).toUpperCase();
      if (!prefix && !currencies.has(code)) return word;
      codes.add(code === "CA" ? "CAD" : code === "US" ? "USD" : code);
      return "";
    }).replace(/\$ +/g, "$").replace(/ +/g, " ").trim();
    if (codes.size > 1 || /\b(?:CAD|USD)\b/i.test(line)) return null;
    const heading = header.exec(line);
    if (heading) {
      if (columns) return null;
      columns = heading[1] ? 4 : 2;
      continue;
    }
    if (!columns || result.totalCents) {
      if (taxWords.test(line) || /\b(?:sub ?total|total)\b|\$|\d\.\d\d\b|%/i.test(line)) return null;
      continue;
    }

    const tokens = line.split(" ");
    const amount = cents(tokens.pop());
    if (amount === null || !tokens.length) return null;
    const label = tokens.join(" ").replace(/:$/, "").trim();
    if (total.test(label)) {
      if (!amount || amount !== subtotal + taxCents) return null;
      result.totalCents = amount;
    } else if (/^sub ?total$/i.test(label)) {
      if (!subtotal || subtotalSeen || result.tax || amount !== subtotal) return null;
      subtotalSeen = true;
    } else if (taxWords.test(label)) {
      const rate = taxRate.exec(label);
      if (!rate || !subtotal || result.tax) return null;
      const tax = rateOf(rate[2], rate[3]);
      if (taxOn(subtotal, tax) !== amount) return null;
      result.tax = { label: rate[1], ...tax };
      taxCents = amount;
    } else {
      if (subtotalSeen || result.tax || !amount) return null;
      const unitCents = columns === 4 ? cents(tokens.pop()) : amount;
      const quantity = columns === 4 ? tokens.pop() : "1";
      const qty = Number(quantity);
      if (!/^[1-9]\d*(?:\.0{1,2})?$/.test(quantity) || !Number.isSafeInteger(qty) || !unitCents || qty * unitCents !== amount) return null;
      const text = tokens.join(" ");
      if (!/\p{L}/u.test(text) || /\b(?:total|subtotal)\b|\$|%|\d\.\d\d\b|[-−–+]$|\d+ [\d,]+$/i.test(text)) return null;
      result.items.push({ text, qty, unitCents });
      subtotal += amount;
    }
  }
  const [currency] = codes;
  if (currency && currency !== "CAD" && currency !== "USD") return null;
  if (currency) result.currency = currency;
  return result.totalCents && result.items.length ? result : null;
}
