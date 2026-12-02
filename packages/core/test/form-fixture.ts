// A made-up two-page listing agreement shaped like a board form: clauses in
// small type, initials in the footer of every page as underscores, and a
// signature block of drawn rules with labels printed under them.

import { PDFDocument, rgb, StandardFonts } from "pdf-lib";

export async function sampleForm(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const clauses = [
    "1. The Seller lists the Property at 40 Sample Avenue with the Brokerage for the Listing Period.",
    "2. The Seller agrees to pay the Brokerage a commission of 7% on the first $100,000 and 3% on the balance.",
    "3. This Agreement ends at 11:59 p.m. on March 31, 2027 unless the Parties extend it in writing.",
    "4. The Seller confirms they have read and understood the Brokerage's Consumer Relationships Guide.",
  ];
  for (let n = 1; n <= 2; n += 1) {
    const page = doc.addPage([612, 792]);
    page.drawText("EXCLUSIVE SELLER LISTING AGREEMENT", { x: 50, y: 740, size: 14, font: bold });
    let y = 700;
    for (const clause of n === 1 ? clauses : clauses.slice(0, 1)) {
      page.drawText(clause, { x: 50, y, size: 9, font });
      y -= 18;
    }
    if (n === 2) {
      // Two sellers, each with a signature and a date, then the brokerage.
      const block = (x: number, y: number, label: string, w: number) => {
        page.drawLine({ start: { x, y }, end: { x: x + w, y }, thickness: 0.7, color: rgb(0, 0, 0) });
        page.drawText(label, { x, y: y - 10, size: 7, font });
      };
      block(50, 520, "Signature of Seller", 220);
      block(300, 520, "Date", 120);
      block(50, 470, "Signature of Seller", 220);
      block(300, 470, "Date", 120);
      block(50, 420, "Print name of Brokerage Representative", 220);
      block(50, 300, "Address of the Property", 300);
    }
    if (n === 1) page.drawText("Buyer: ______________________   Date: ____________", { x: 50, y: 200, size: 9, font });
    page.drawText(`Seller's Initials ________  ________     Page ${n} of 2`, { x: 330, y: 40, size: 8, font });
  }
  return doc.save();
}
