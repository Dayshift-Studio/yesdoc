import assert from "node:assert/strict";
import test from "node:test";

const { pdfDetails } = await import(new URL("../public/pdf-details.js", import.meta.url).href);
const page = [0, 0, 612, 792];
const cell = (str: string, x: number, y: number) =>
  ({ str, transform: [11, 0, 0, 11, x, y], width: str.length * 6, height: 11 });

test("an image-only scan gives no suggestions, even with whitespace from the PDF reader", () => {
  assert.deepEqual(pdfDetails([], page), { noText: true });
  assert.deepEqual(pdfDetails([cell("  \t", 40, 720)], page), { noText: true });
});

test("two Bill To blocks never select a recipient by reading order", () => {
  const result = pdfDetails([
    cell("Bill To", 40, 680), cell("Bill To", 320, 680),
    cell("Lynn Park", 40, 660), cell("Jo Dale", 320, 660),
    cell("lynn@example.test", 40, 640), cell("jo@example.test", 320, 640),
  ], page);
  assert.equal(result.contact, undefined);
});

test("an ambiguous Bill To email keeps the customer name but leaves the address blank", () => {
  const { contact } = pdfDetails([
    cell("Bill To: Lynn Park", 40, 680),
    cell("lynn@example.test", 40, 660), cell("office@example.test", 40, 640),
  ], page);
  assert.equal(contact.name, "Lynn Park");
  assert.equal(contact.email, undefined);
});

test("interleaved invoice columns keep the seller and customer separate", () => {
  const header = [
    cell("Invoice #A-102", 40, 730),
    cell("From", 40, 680), cell("Bill To:", 320, 680),
    cell("Lynn Park", 320, 660), cell("West Hill Electric", 40, 660),
    cell("office@example.test", 40, 640),
  ];
  const result = pdfDetails([...header, cell("lynn@example.test", 320, 640)], page);
  assert.equal(result.title, "Invoice #A-102");
  assert.equal(result.from, "West Hill Electric");
  assert.deepEqual(result.contact, { source: "Bill To", name: "Lynn Park", email: "lynn@example.test" });
  assert.equal(pdfDetails(header, page).contact.email, undefined);
  assert.equal(pdfDetails([...header, cell("OFFICE@example.test", 320, 640)], page).contact.email, undefined);
});
