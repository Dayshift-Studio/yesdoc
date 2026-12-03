// Made-up forms for the eval, each drawn the way a kind of real form marks
// where people sign: rules with labels under, beside or above them, runs of
// underscores, boxes for initials, fillable fields with good and bad names.
// Each comes with the truth: every place a person signs, initials, dates or
// prints their name, and nothing else. Lines for prices and addresses are
// drawn too, and must not be found.

import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";

import type { PlaceKind } from "../src/form.ts";

export type Truth = { page: number; kind: PlaceKind; x: number; y: number; w: number; h: number; note?: string };
export type EvalForm = { name: string; about: string; bytes: Uint8Array; truth: Truth[]; /** Not expected to work without looking at the page as a picture. */ needsEyes?: true; /** Its labels are not ones our rules know: a decision model has to say what the lines are. */ needsModel?: true };

type Pen = {
  doc: PDFDocument;
  page: PDFPage;
  n: number;
  font: PDFFont;
  bold: PDFFont;
  truth: Truth[];
  text(words: string, x: number, y: number, size?: number, bold?: boolean): number;
  rule(x: number, y: number, w: number): void;
  box(x: number, y: number, w: number, h: number): void;
  expect(kind: PlaceKind, x: number, y: number, w: number, h?: number, note?: string): void;
  next(size?: [number, number]): void;
};

const BLACK = rgb(0, 0, 0);

async function pen(size: [number, number] = [612, 792]): Promise<Pen> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const p: Pen = {
    doc,
    font,
    bold,
    page: doc.addPage(size),
    n: 1,
    truth: [],
    text(words, x, y, s = 9, b = false) {
      p.page.drawText(words, { x, y, size: s, font: b ? bold : font });
      return (b ? bold : font).widthOfTextAtSize(words, s);
    },
    rule(x, y, w) {
      p.page.drawLine({ start: { x, y }, end: { x: x + w, y }, thickness: 0.6, color: BLACK });
    },
    box(x, y, w, h) {
      p.page.drawRectangle({ x, y, width: w, height: h, borderColor: BLACK, borderWidth: 0.6 });
    },
    expect(kind, x, y, w, h = kind === "signature" ? 28 : 16, note) {
      p.truth.push({ page: p.n, kind, x, y, w, h, ...(note ? { note } : {}) });
    },
    next(s = size) {
      p.page = doc.addPage(s);
      p.n += 1;
    },
  };
  return p;
}

const CLAUSES = [
  "1. The Buyer agrees to buy and the Seller agrees to sell the Property for the Purchase Price.",
  "2. The Buyer will pay a deposit of $__________ to the Seller's brokerage on or before the date below.",
  "3. This contract is subject to the conditions in section 8, which the Buyer may waive or satisfy in writing.",
  "4. Completion Day is ______________, 20____ and the Seller will give vacant possession at 12 noon.",
  "5. Time is of the essence. This contract may be signed in counterparts and delivered electronically.",
];

function clauses(p: Pen, from = 700) {
  let y = from;
  for (const clause of CLAUSES) {
    p.text(clause, 50, y);
    y -= 16;
  }
  return y;
}

/** A label printed under a rule, and the rule. */
function under(p: Pen, x: number, y: number, w: number, label: string, kind?: PlaceKind) {
  p.rule(x, y, w);
  p.text(label, x, y - 10, 7);
  if (kind) p.expect(kind, x, y, w);
}

/** A board purchase contract: boxes for initials in every footer, and a signing block with witnesses. */
async function boardContract(): Promise<EvalForm> {
  const p = await pen();
  for (let n = 1; n <= 4; n += 1) {
    if (n > 1) p.next();
    p.text("RESIDENTIAL PURCHASE CONTRACT", 50, 745, 13, true);
    const y = clauses(p);
    p.text("Purchase Price: $", 50, y - 20);
    p.rule(125, y - 22, 150);
    p.text("Municipal address:", 300, y - 20);
    p.rule(380, y - 22, 180);
    // Footer: small boxes with their labels to the left.
    p.text("Buyer's Initials", 300, 36, 7);
    p.box(355, 30, 28, 18);
    p.box(387, 30, 28, 18);
    p.expect("initials", 355, 30, 28, 18);
    p.expect("initials", 387, 30, 28, 18);
    p.text("Seller's Initials", 430, 36, 7);
    p.box(485, 30, 28, 18);
    p.box(517, 30, 28, 18);
    p.expect("initials", 485, 30, 28, 18);
    p.expect("initials", 517, 30, 28, 18);
    p.text(`Page ${n} of 4`, 50, 36, 7);
    if (n === 4) {
      p.text("SIGNED AND DATED at ______________, Alberta at ______ a.m./p.m. on ______________, 20____.", 50, 520);
      for (const [row, who] of [[470, "Buyer"], [420, "Buyer"], [330, "Seller"], [280, "Seller"]] as const) {
        under(p, 50, row, 200, `Signature of ${who}`, "signature");
        under(p, 290, row, 180, "Signature of Witness", "signature");
        under(p, 50, row - 22, 200, `Print Name of ${who}`, "name");
        under(p, 290, row - 22, 180, "Print Name of Witness", "name");
      }
      under(p, 50, 200, 300, "Address of Seller");
      under(p, 380, 200, 150, "Phone");
    }
  }
  return { name: "board-contract", about: "Board purchase contract: initials boxes in each footer, signature rules with labels under them, witnesses", bytes: await p.doc.save(), truth: p.truth };
}

/** Labels to the left of drawn rules, and a date beside each. */
async function labelsBeside(): Promise<EvalForm> {
  const p = await pen();
  p.text("BUYER REPRESENTATION AGREEMENT", 50, 745, 13, true);
  clauses(p);
  let y = 420;
  for (const who of ["Buyer's Signature:", "Buyer's Signature:", "Brokerage Representative Signature:"]) {
    const w = p.text(who, 50, y);
    p.rule(50 + w + 6, y - 2, 200);
    p.expect("signature", 50 + w + 6, y - 2, 200);
    const d = p.text("Date:", 400, y);
    p.rule(400 + d + 6, y - 2, 110);
    p.expect("date", 400 + d + 6, y - 2, 110);
    y -= 44;
  }
  p.text("Property address:", 50, y);
  p.rule(130, y - 2, 300);
  p.text("Email:", 50, y - 30);
  p.rule(85, y - 32, 200);
  return { name: "labels-beside", about: "Labels to the left of drawn rules (\"Buyer's Signature: ____  Date: ____\")", bytes: await p.doc.save(), truth: p.truth };
}

/** Labels printed above the rule they name, as on many brokerage forms. */
async function labelsAbove(): Promise<EvalForm> {
  const p = await pen();
  p.text("LISTING AMENDMENT", 50, 745, 13, true);
  clauses(p);
  let y = 440;
  for (const who of ["SELLER", "SELLER", "BROKERAGE"]) {
    p.text(`${who} SIGNATURE`, 50, y + 30, 7, true);
    p.rule(50, y, 220);
    p.expect("signature", 50, y, 220);
    p.text("DATE", 310, y + 30, 7, true);
    p.rule(310, y, 120);
    p.expect("date", 310, y, 120);
    y -= 70;
  }
  return { name: "labels-above", about: "Labels printed above the rule they name", bytes: await p.doc.save(), truth: p.truth };
}

/** A company's signing block: By, Name, Title, Date, in underscores. */
async function byNameTitle(): Promise<EvalForm> {
  const p = await pen();
  p.text("COMMERCIAL LEASE", 50, 745, 13, true);
  clauses(p);
  const per = (words: string, x: number, y: number) => {
    p.text(words, x, y);
    const label = words.slice(0, words.indexOf("_"));
    const start = x + p.font.widthOfTextAtSize(label, 9);
    return [start, p.font.widthOfTextAtSize(words.slice(label.length), 9)] as const;
  };
  for (const x of [50, 320]) {
    p.text(x === 50 ? "LANDLORD:" : "TENANT:", x, 470, 9, true);
    let [s, w] = per("By: ______________________________", x, 440);
    p.expect("signature", s, 440, w);
    [s, w] = per("Name: ____________________________", x, 418);
    p.expect("name", s, 418, w);
    per("Title: ____________________________", x, 396);
    [s, w] = per("Date: ____________________________", x, 374);
    p.expect("date", s, 374, w);
  }
  p.text("Rent per month: $______________   Term: ______________ months", 50, 540);
  return { name: "by-name-title", about: "Company signing block in underscores: By, Name, Title, Date", bytes: await p.doc.save(), truth: p.truth };
}

/** An X before the rule and the party in brackets under it. */
async function xMarks(): Promise<EvalForm> {
  const p = await pen();
  p.text("WAIVER OF CONDITIONS", 50, 745, 13, true);
  clauses(p);
  let y = 430;
  for (const who of ["(Buyer)", "(Buyer)", "(Seller)", "(Seller)"]) {
    p.text("X", 50, y + 2, 11, true);
    p.rule(64, y, 220);
    p.text(who, 64, y - 10, 7);
    p.expect("signature", 64, y, 220);
    p.rule(330, y, 120);
    p.text("(Date)", 330, y - 10, 7);
    p.expect("date", 330, y, 120);
    y -= 48;
  }
  return { name: "x-marks", about: "An X before each rule and the party in brackets under it", bytes: await p.doc.save(), truth: p.truth };
}

/** A fillable form with fields named the way forms software names them, well and badly. */
async function fillable(names: "clear" | "numbered"): Promise<EvalForm> {
  const p = await pen();
  const form = p.doc.getForm();
  p.text("OFFER TO PURCHASE", 50, 745, 13, true);
  clauses(p);
  let made = 0;
  const field = (clear: string, x: number, y: number, w: number, h: number, kind?: PlaceKind, value?: string) => {
    made += 1;
    const one = form.createTextField(names === "clear" ? clear : `Text${made}`);
    if (value) one.setText(value);
    one.addToPage(p.page, { x, y, width: w, height: h, borderWidth: 0 });
    if (kind) p.expect(kind, x, y, w, h);
  };
  p.text("Purchase price", 50, 560);
  field("PurchasePrice", 130, 555, 140, 16, undefined, "$450,000");
  p.text("Possession date", 300, 560);
  field("PossessionDate", 380, 555, 120, 16, undefined, "2027-01-15");
  p.text("Deposit", 50, 530);
  field("Deposit", 130, 525, 140, 16);
  let y = 420;
  for (const n of [1, 2]) {
    p.text(`Buyer ${n} signature`, 50, y + 22, 7);
    field(`Buyer${n}Signature`, 50, y, 220, 20, "signature");
    p.text("Date signed", 300, y + 22, 7);
    field(`Buyer${n}_Date_Signed`, 300, y, 110, 20, "date");
    p.text("Print name", 430, y + 22, 7);
    field(`Buyer${n}PrintName`, 430, y, 130, 20, "name");
    y -= 60;
  }
  p.text("Completion date", 300, 530);
  field("CompletionDate", 380, 525, 120, 16);
  p.text("Buyer initials", 400, 36, 7);
  field("Buyer1Initials", 455, 30, 40, 18, "initials");
  field("Buyer2Initials", 500, 30, 40, 18, "initials");
  return {
    name: `fillable-${names}`,
    about: names === "clear" ? "Fillable PDF with fields named for what they hold (Buyer1Signature, Buyer1_Date_Signed)" : "Fillable PDF whose fields are only numbered (Text1, Text2): the printed labels must say what they are",
    bytes: await p.doc.save(),
    truth: p.truth,
  };
}

/** A form that is mostly a table, with one signing row at the bottom. */
async function table(): Promise<EvalForm> {
  const p = await pen();
  p.text("SCHEDULE A: INCLUSIONS AND EXCLUSIONS", 50, 745, 13, true);
  for (let row = 0; row < 12; row += 1) {
    p.box(50, 690 - row * 24, 250, 24);
    p.box(300, 690 - row * 24, 262, 24);
    p.text(row === 0 ? "Item" : `Item ${row}`, 56, 698 - row * 24, 8);
    if (row === 0) p.text("Signature of inspector, if inspected", 306, 698, 8);
  }
  p.rule(50, 380, 512);
  under(p, 50, 320, 200, "Seller", "signature");
  under(p, 280, 320, 100, "Date", "date");
  under(p, 50, 270, 200, "Buyer", "signature");
  under(p, 280, 270, 100, "Date", "date");
  p.text("Initials: ________ ________", 420, 40, 8);
  const start = 420 + p.font.widthOfTextAtSize("Initials: ", 8);
  const run = p.font.widthOfTextAtSize("________", 8);
  p.expect("initials", start, 40, run);
  p.expect("initials", start + run + p.font.widthOfTextAtSize(" ", 8), 40, run);
  return { name: "table", about: "A schedule that is mostly table cells, with a signing row and initials at the bottom", bytes: await p.doc.save(), truth: p.truth };
}

/** Pages whose crop box does not start at zero, and a landscape page. */
async function offsetPages(): Promise<EvalForm> {
  const p = await pen();
  p.page.setCropBox(20, 30, 572, 732);
  p.text("NOTICE OF FULFILLMENT", 70, 700, 13, true);
  p.rule(70, 400, 200);
  p.text("Signature of Buyer", 70, 390, 7);
  p.truth.push({ page: 1, kind: "signature", x: 50, y: 370, w: 200, h: 28 });
  p.rule(320, 400, 100);
  p.text("Date", 320, 390, 7);
  p.truth.push({ page: 1, kind: "date", x: 300, y: 370, w: 100, h: 16 });
  p.next([792, 612]);
  p.text("ACKNOWLEDGEMENT", 50, 560, 13, true);
  under(p, 50, 200, 240, "Signature of Seller", "signature");
  under(p, 330, 200, 120, "Date", "date");
  return { name: "offset-pages", about: "A cropped page that does not start at zero, and a landscape page", bytes: await p.doc.save(), truth: p.truth };
}

/** Lots of lines to fill in and none to sign: nothing should be found. */
async function nothingToSign(): Promise<EvalForm> {
  const p = await pen();
  p.text("PROPERTY INFORMATION SHEET", 50, 745, 13, true);
  let y = 700;
  for (const label of ["Legal description:", "Year built:", "Square footage:", "Annual taxes: $", "Heating type:", "Name of condominium corporation:", "Date of last roof replacement:", "Owner occupied since:"]) {
    const w = p.text(label, 50, y);
    p.rule(56 + w, y - 2, 220);
    y -= 30;
  }
  p.text("Remarks: __________________________________________________________", 50, y);
  return { name: "nothing-to-sign", about: "A sheet of lines to fill in with nothing to sign: nothing should be found", bytes: await p.doc.save(), truth: p.truth };
}

/** A form in French: the lines are found, but our rules don't know the words beside them. */
async function french(): Promise<EvalForm> {
  const p = await pen();
  p.text("CONTRAT DE COURTAGE", 50, 745, 13, true);
  p.text("Le vendeur confie au courtier la vente de l'immeuble au prix de ____________ $.", 50, 700);
  under(p, 50, 520, 200, "Signature du vendeur", "signature");
  under(p, 290, 520, 120, "Date", "date");
  under(p, 50, 470, 200, "Vendeur 2", "signature");
  under(p, 290, 470, 120, "Fait le", "date");
  under(p, 50, 420, 200, "Nom en lettres moulees", "name");
  under(p, 50, 370, 300, "Adresse de l'immeuble");
  const w = p.text("Paraphes du vendeur", 380, 36, 7);
  p.box(386 + w, 30, 28, 18);
  p.expect("initials", 386 + w, 30, 28, 18);
  return { name: "french", about: "A form in French: the lines are found, but only a model knows what \"Fait le\" or \"Paraphes\" mean", bytes: await p.doc.save(), truth: p.truth, needsModel: true };
}

/** A scan: the page is a picture, with no text or lines to read. */
async function scanned(): Promise<EvalForm> {
  const p = await pen();
  // A grey block stands for the picture of the page; nothing on it can be read.
  p.page.drawRectangle({ x: 40, y: 40, width: 532, height: 712, color: rgb(0.96, 0.96, 0.96) });
  p.truth.push({ page: 1, kind: "signature", x: 50, y: 200, w: 220, h: 28 });
  p.truth.push({ page: 1, kind: "date", x: 300, y: 200, w: 120, h: 16 });
  return { name: "scanned", about: "A scanned page: a picture with no text or lines in it", bytes: await p.doc.save(), truth: p.truth, needsEyes: true };
}

/** Wordings and layouts written after the reader was tuned on the forms above, to see how it does on ones it was not tuned to. */
async function otherWordings(): Promise<EvalForm> {
  const p = await pen();
  p.text("TENANCY AGREEMENT", 50, 750, 13, true);
  p.text("The Tenant will pay rent of $________ on the first day of each month, starting ____________.", 50, 715);
  p.text("Date of birth: ____________   Driver's licence: ____________   Signature of previous landlord not required.", 50, 695);
  // Bare "Signature" and "Date (mm/dd/yyyy)" under rules.
  under(p, 50, 620, 200, "Signature", "signature");
  under(p, 290, 620, 120, "Date (mm/dd/yyyy)", "date");
  // "Tenant #2 Signature" beside, larger type.
  let w = p.text("Tenant #2 Signature", 50, 572, 11);
  p.rule(56 + w, 570, 180);
  p.expect("signature", 56 + w, 570, 180);
  // "Authorized Signature" above a rule, and the printed name beside it.
  p.text("Authorized Signature", 50, 530, 8);
  p.rule(50, 505, 200);
  p.expect("signature", 50, 505, 200);
  p.text("Printed Name", 290, 530, 8);
  p.rule(290, 505, 160);
  p.expect("name", 290, 505, 160);
  // A rule made of dashes, with "Landlord" under it.
  for (let x = 50; x < 250; x += 6) p.page.drawLine({ start: { x, y: 450 }, end: { x: x + 4, y: 450 }, thickness: 0.6, color: BLACK });
  p.text("Landlord", 50, 440, 7);
  p.expect("signature", 50, 450, 200, 28, "dashed rule");
  // "Initial here" with an underscore run, and boxes with the label under them.
  w = p.text("Initial here: ______", 50, 400);
  const start = 50 + p.font.widthOfTextAtSize("Initial here: ", 9);
  p.expect("initials", start, 400, w - (start - 50));
  p.box(300, 392, 30, 20);
  p.box(336, 392, 30, 20);
  p.text("Tenant initials", 300, 382, 7);
  p.expect("initials", 300, 392, 30, 20);
  p.expect("initials", 336, 392, 30, 20);
  // Signature and date on one rule: "Witness signature / date".
  under(p, 50, 330, 260, "Witness signature / date", "signature");
  // Not for signing.
  under(p, 50, 270, 200, "Emergency contact name and phone");
  under(p, 290, 270, 160, "Move-in date");
  p.text("Number of occupants: ______   Pets: ______   Parking stall: ______", 50, 230);
  return { name: "other-wordings", about: "Held out: wordings and layouts not used while tuning (bare \"Signature\", dashed rule, labels under boxes)", bytes: await p.doc.save(), truth: p.truth };
}

export async function evalForms(): Promise<EvalForm[]> {
  return [await boardContract(), await labelsBeside(), await labelsAbove(), await byNameTitle(), await xMarks(), await fillable("clear"), await fillable("numbered"), await table(), await offsetPages(), await nothingToSign(), await otherWordings(), await french(), await scanned()];
}
