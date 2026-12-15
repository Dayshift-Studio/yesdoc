import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument } from "pdf-lib";

// Browser module, loaded directly as it is in Form Studio.
const { invoicePrices } = await import(new URL("../public/pdf-prices.js", import.meta.url).href);
const view = [0, 0, 612, 792];
function extract(...rows: string[]) {
  const items = rows.flatMap((row, line) => row.split("|").map((str, col) => ({
    str, width: str.length * 5, height: 10,
    transform: [10, 0, 0, 10, [34, 305, 391, 505][col], 700 - line * 20 + (col % 2)],
  })));
  return invoicePrices(items.reverse(), view);
}

test("recovers only the printed items, recomputing quantity, subtotal, rounded tax and total from PDF.js", async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]);
  const lines = [
    ["INVOICE #128"],
    ["Description", "Qty", "Unit price", "Amount"],
    ["Install cedar gate", "2", "$600.00", "$1,200.00"],
    ["Hinges", "1", "$8.10", "$8.10"],
    ["Subtotal", "$1,208.10"], ["GST (5%)", "$60.41"], ["Grand total (CAD)", "$1,268.51"],
  ];
  for (const [i, row] of lines.entries()) {
    row.forEach((text, col) => page.drawText(text, {
      x: row.length === 2 ? [365, 505][col] : [34, 305, 391, 505][col], y: 710 - i * 26, size: 11,
    }));
  }
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: await pdf.save(), verbosity: 0 }).promise;
  try {
    const first = await doc.getPage(1);
    const { items } = await first.getTextContent();
    assert.deepEqual(invoicePrices(items, first.view), {
      items: [{ text: "Install cedar gate", qty: 2, unitCents: 60000 }, { text: "Hinges", qty: 1, unitCents: 810 }],
      totalCents: 126851, currency: "CAD", tax: { label: "GST", bps: 500 },
    });
  } finally {
    await doc.destroy();
  }
});

test("two-column prices and a bare dollar sign leave currency up to the sender", () => {
  assert.deepEqual(extract("Estimate #42", "Description|Amount", "Paint room 3|$750", "Trim|$ 15.25", "Total:|$765.25"), {
    items: [{ text: "Paint room 3", qty: 1, unitCents: 75000 }, { text: "Trim", qty: 1, unitCents: 1525 }],
    totalCents: 76525,
  });
  assert.deepEqual(extract("Item Quantity Rate Total", "Labour 3 $10.00 $30.00", "Sales tax 8.25% $2.48", "Total USD $32.48"), {
    items: [{ text: "Labour", qty: 3, unitCents: 1000 }], totalCents: 3248, currency: "USD",
    tax: { label: "Sales tax", bps: 825 },
  });
  assert.deepEqual(extract("Bill to: Bob Lee", "All prices in CAD", "Description|Qty|Price|Amount",
    "Trip|1.00|CA$25|CA$25", "Total|CA$25"), {
    items: [{ text: "Trip", qty: 1, unitCents: 2500 }], totalCents: 2500, currency: "CAD",
  });
});

const small = ["Description|Amount", "Labour|$100.00"];
test("requires one clear table, price on every row and one matching total", () => {
  for (const lines of [
    [], ["Invoice", "Total $100.00"], small, [...small, "Subtotal $100.00"], [...small, "Total $100.01"],
    [...small, "Subtotal $99.00", "Total $100.00"], [...small, "Total $100.00", "Total $100.00"],
    [...small, "Materials supplied separately", "Total $100.00"], [...small, "Total $100.00", "Travel $20.00"],
    ["Description Amount", "Labour $1,00.00", "Total $100.00"], ["Description Amount", "Labour $0", "Total $0"],
    ["Description Qty Rate Amount", "Labour 2 $60 $100", "Total $100"],
    ["Description Qty Rate Amount", "Labour 2.5 $40 $100", "Total $100"],
    ["Item Amount", "Labour $9007199254740992.00", "Total $9007199254740992.00"],
    ["Item Amount", "Labour - $100.00", "Total $100.00"],
    ["Item Amount", "Labour|2|50|100", "Total $100.00"],
  ]) assert.equal(extract(...lines), null, lines.join(" / "));
});

test("declines settlement details, uncertain taxes and conflicting or unsupported currencies", () => {
  for (const lines of [
    ...["Deposit $25", "Amount Paid: $100", "Payments $0.00", "Balance due $100", "Credit applied $0", "GST included", "VAT 0%"].map(note => [...small, "Total $100", note]),
    ["Deposit required", ...small, "Total $100"], [...small, "Tax $5", "Total $105"],
    [...small, "GST (5%) $4.99", "Total $104.99"], [...small, "GST 5% $5", "PST 7% $7", "Total $112"],
    [...small, "GST 5% $5", "Total $100"], [...small, "VAT 5% $5", "Total $105"],
    ["Currency: EUR", ...small, "Total $100"], ["All prices in AUD", ...small, "Total $100"],
    [...small, "Total £100"], ["Currency: USD", ...small, "Total CAD $100"],
    ["Item Amount", "Labour US$100", "Total CA$100"],
    ["Item Amount", "Labour A$100", "Total $100"],
    ["Item Amount", "CAD drafting $100", "Total $100"],
  ]) assert.equal(extract(...lines), null, lines.join(" / "));
});
