import assert from "node:assert/strict";
import test from "node:test";

import type { FrozenDoc, Obligations } from "@yesdoc/core";

import { agreedBySide, completedLetter, paymentLetter, senderSubject } from "../src/completed-email.ts";
import { letterHtml, letterText, plainLook } from "../src/email.ts";

/** A wedding booking with a pick, a field, a tick, a deposit schedule and a term. */
export function weddingFrozen(): FrozenDoc {
  return {
    yesdoc: 1,
    docId: "doc1",
    n: 1,
    title: "Wedding photography for Jordan & Priya",
    from: { name: "Harbour Light Photo", email: "hello@harbourlight.example" },
    to: { name: "Jordan Lee" },
    date: "2026-12-08",
    currency: "CAD",
    parts: [
      { kind: "heading", id: "h", text: "Your day" },
      { kind: "lines", id: "pkg", title: "Coverage", lines: [
        { id: "full", text: "Full-day coverage, two photographers", qty: 1, unitCents: 420000, cents: 420000, features: ["10 hours", "Online gallery"] },
        { id: "album", text: "Printed album", qty: 1, unitCents: 65000, cents: 65000 },
      ], left: [{ id: "drone", text: "Drone shots" }] },
      { kind: "choice", id: "style", ask: "Editing style?", picked: { id: "warm", text: "Warm film look" }, left: [{ id: "clean", text: "Clean and bright" }] },
      { kind: "field", id: "date", ask: "Wedding date", type: "date", value: "2027-06-14" },
      { kind: "acknowledge", id: "ack", text: "We will share a shot list at least two weeks before the day.", ticked: true },
      { kind: "schedule", id: "pay", steps: [
        { id: "pay.0", text: "Deposit", cents: 145500, due: "Within 7 days of signing" },
        { id: "pay.1", text: "Balance", cents: 339500, date: "2027-05-31" },
      ] },
      { kind: "term", id: "t", term: { months: 12, renews: false, startsSays: "from signing", says: "12 months from signing, then it ends." } },
    ],
    subtotalCents: 485000,
    taxBps: 500,
    taxLabel: "GST",
    taxCents: 24250,
    totalCents: 509250,
    signers: [{ id: "s1", name: "Jordan Lee", email: "jordan@example.com" }, { id: "s2", name: "Priya Shah", email: "priya@example.com" }],
  } as FrozenDoc;
}

export const weddingDue: Obligations = {
  steps: [
    { id: "pay.0", part: "pay", text: "Deposit", cents: 145500, leftCents: 145500, date: "2026-12-15", status: "upcoming", days: 7 },
    { id: "pay.1", part: "pay", text: "Balance", cents: 339500, leftCents: 339500, date: "2027-05-31", status: "upcoming", days: 174 },
    { id: "t.ends", part: "t", text: "Ends", date: "2027-12-08", status: "upcoming", days: 365 },
  ],
  next: { id: "pay.0", part: "pay", text: "Deposit", cents: 145500, leftCents: 145500, date: "2026-12-15", status: "upcoming", days: 7 },
};

const signedBy = [{ name: "Jordan Lee", at: "2026-12-08T14:02:00Z" }, { name: "Priya Shah", at: "2026-12-08T15:40:00Z" }];

test("each side's part is worked out from the signed version alone", () => {
  const agreed = agreedBySide(weddingFrozen());
  assert.deepEqual(agreed.business, ["Full-day coverage, two photographers", "Printed album"]);
  assert.deepEqual(agreed.client, [
    "Editing style: Warm film look",
    "Wedding date: Jun 14, 2027",
    "We will share a shot list at least two weeks before the day.",
  ]);
  assert.deepEqual(agreed.both, ["12 months from signing, then it ends."]);
});

test("a signer's copy leads with their side, then the business's, then what's next", () => {
  const letter = completedLetter({ frozen: weddingFrozen(), person: { name: "Priya Shah", email: "priya@example.com" }, side: "signer", signedBy, due: weddingDue, link: "https://yesdoc.app/d/doc1", check: "https://yesdoc.app/check", repliesReach: "Harbour Light Photo" });
  const text = letterText(letter);
  assert.match(text, /^Hello Priya,\n\nEveryone has signed\. Your PDF is attached\./);
  assert.match(text, /"Wedding photography for Jordan & Priya" from Harbour Light Photo\nTotal: \$5,092\.50 CAD\nSigned by Jordan Lee and Priya Shah/);
  assert.equal(text.match(/\$5,092\.50/g)?.length, 1);
  assert.ok(text.indexOf("You agreed to:") < text.indexOf("Harbour Light Photo agreed to:"));
  assert.match(text, /Schedule:\n- Next · Deposit, \$1,455\.00, due Dec 15, 2026\n- Balance, \$3,395\.00, due May 31, 2027\n- Ends: Dec 8, 2027/);
  assert.match(text, /Reply to this email to reach Harbour Light Photo\./);
  assert.match(text, /Open the signed agreement:\nhttps:\/\/yesdoc\.app\/d\/doc1/);
  assert.equal(letter.card?.kicker, "Signed Dec 8, 2026");
  const html = letterHtml(plainLook(), letter);
  assert.match(html, /Jordan &amp; Priya/);
  assert.doesNotMatch(html, /<script/);
});

test("the business's copy names who signed and leads with its own side", () => {
  const letter = completedLetter({ frozen: weddingFrozen(), person: { name: "Harbour Light Photo", email: "hello@harbourlight.example" }, side: "sender", signedBy, due: weddingDue, link: "https://yesdoc.app/d/doc1", check: "https://yesdoc.app/check" });
  const text = letterText(letter);
  assert.match(text, /^Your sealed PDF is attached for your records/);
  assert.match(text, /Fully signed Dec 8, 2026/);
  assert.match(text, /Signed by Jordan Lee and Priya Shah/);
  assert.ok(text.indexOf("View signed agreement") < text.indexOf("Your scope"));
  const html = letterHtml(plainLook(), letter);
  assert.ok(html.includes("View signed agreement") && html.indexOf("View signed agreement") < html.indexOf("Your scope"));
  assert.equal(html.match(/View signed agreement/g)?.length, 1);
  assert.match(text, /Your scope:\n- /);
  assert.ok(text.indexOf("Your scope:") < text.indexOf("Jordan Lee and Priya Shah agreed to:"));
  assert.doesNotMatch(text, /Signed price of/);
  assert.doesNotMatch(text, /Reply to this email/);
});

test("sender subjects are single-line and distinguish a completed change", () => {
  const frozen = weddingFrozen();
  assert.equal(senderSubject(frozen, signedBy), "Everyone signed your agreement");
  const single = { ...frozen, signers: [frozen.signers[0]!] };
  const signer = [{ name: "Sam\r\nRivera", at: signedBy[0]!.at }];
  assert.equal(senderSubject(single, signer), "Sam Rivera signed your agreement");
  const change = { k: 2, since: 1, note: "Album", changes: ["New album"], wasTotalCents: 441000 };
  assert.equal(senderSubject({ ...single, change }, signer), "Sam Rivera signed change order 2");
});

test("a payment receipt names neither signer as payer and keeps internal notes out", () => {
  const step = { ...weddingDue.steps[0]!, status: "paid" as const, leftCents: 0 };
  const transfer = {
    p: 4, at: "2026-12-12T20:00:00Z", paidOn: "2026-12-11", step: step.id, kind: "payment" as const,
    amountCents: step.cents!, method: "e-transfer" as const, source: "recorded" as const,
    reference: "bankref", note: "private memo",
  };
  const uri = "https://example.test/d/book";
  const notice = paymentLetter(weddingFrozen(), step, transfer, weddingDue.steps[1], uri);
  const body = letterText(notice);
  assert.match(body, /recorded a payment of \$1,455\.00 CAD/);
  assert.match(body, /Method: e-Transfer/);
  assert.match(body, /Dec 11, 2026/);
  assert.doesNotMatch(body, /Dec 12|your e-Transfer|Left on this step|bankref|private memo/);
  assert.equal(notice.button!.href, uri + "/receipt/4.pdf");
  assert.equal(notice.after![0]!.link!.href, uri);

  const held = paymentLetter(weddingFrozen(), step, { ...transfer, method: "trust", heldBy: "Example & Co." }, undefined, uri);
  assert.match(letterText(held), /held in trust by Example & Co\./);
  assert.doesNotMatch(letterText(held), /payment received|recorded a payment|Next:|Payment receipt/i);
  assert.match(letterHtml(plainLook(), held), /Example &amp; Co\./);
});

test("a long signed schedule still tells both sides about the next payment once", () => {
  const next = { ...weddingDue.steps[0]!, id: "last", text: "Last instalment", cents: 14000, leftCents: 5000, status: "today" as const, days: 0 };
  const done = Array.from({ length: 7 }, (_, i) => ({ id: "work" + i, part: "work", text: "Session " + (i + 1), status: "done" as const }));
  const due = { steps: [...done, next], next };
  for (const side of ["sender", "signer"] as const) {
    const letter = completedLetter({ frozen: weddingFrozen(), person: { name: "Recipient", email: "recipient@example.test" },
      side, signedBy, due, link: "https://yesdoc.app/d/doc1", check: "https://yesdoc.app/check" });
    const text = letterText(letter), html = letterHtml(plainLook(), letter);
    for (const body of [text, html]) {
      assert.equal(body.match(/Last instalment/g)?.length, 1);
      assert.match(body, /Last instalment.*\$50\.00.*Dec 15, 2026/);
      assert.doesNotMatch(body, /due today|Signed price of|Provide, as written/);
      assert.match(body, /\$5,092\.50 CAD/);
    }
  }
});

test("a change order says what it changes", () => {
  const frozen = { ...weddingFrozen(), change: { k: 1, since: 1, note: "Adding the album", changes: ["Adds a printed album, $650.00."], wasTotalCents: 441000 } };
  const text = letterText(completedLetter({ frozen, person: { name: "Jordan Lee", email: "jordan@example.com" }, side: "signer", signedBy, link: "l", check: "c" }));
  assert.match(text, /Change order 1 to Wedding photography/);
  assert.match(text, /What changed:\nThe total changed from \$4,410\.00 to \$5,092\.50, a \$682\.50 increase including tax\.\n- Adds a printed album, \$650\.00\./);
});

test("an overpayment is visible in the signed copy without a demand for the whole price or a claim the refund happened", () => {
  const due: Obligations = { steps: [{ ...weddingDue.steps[0]!, status: "paid", leftCents: 0 }], owedBackCents: 31500 };
  const letter = completedLetter({ frozen: weddingFrozen(), person: { name: "Jordan Lee", email: "jordan@example.com" }, side: "signer", signedBy, due, link: "l", check: "c" });
  for (const text of [letterText(letter), letterHtml(plainLook(), letter)]) {
    assert.match(text, /\$315\.00 above the signed total/);
    assert.doesNotMatch(text, /Everything in the schedule is done|Pay \$5,092|refund recorded/i);
  }
});
