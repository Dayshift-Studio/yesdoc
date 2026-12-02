// The forms eval, as a test: every place on every eval form that can be read
// is found, nothing else is, and each form signs into a clean, sealed PDF
// with its words kept and each place filled. `npm run eval:forms` prints it.
import assert from "node:assert/strict";
import test from "node:test";

import { evalForms } from "../eval/forms.ts";
import { score, totals } from "../eval/score.ts";
import { signAndCheck } from "../eval/sign.ts";
import { kindOf } from "../src/form.ts";

test("the forms eval: every place is found, and nothing that is not one", async () => {
  const forms = (await evalForms()).filter((form) => !form.needsEyes);
  const scores = [];
  for (const form of forms) scores.push(await score(form));
  for (const one of scores) {
    assert.deepEqual(one.missed, [], `${one.name} missed places`);
    assert.deepEqual(one.wrongKind.map((wrong) => wrong.found.label), [], `${one.name} read places as the wrong kind`);
    assert.deepEqual(one.extra.map((spot) => spot.label), [], `${one.name} found places that are not there`);
  }
  const sum = totals(scores);
  assert.ok(sum.expected >= 90);
  assert.equal(sum.right, sum.expected);
});

test("the forms eval: each form signs into a clean PDF with every place filled", async () => {
  for (const form of (await evalForms()).filter((one) => !one.needsEyes)) assert.deepEqual((await signAndCheck(form)).problems, [], form.name);
});

test("a label says what goes on a line only when it is for a signer", () => {
  for (const [label, kind] of [
    ["Signature of Buyer", "signature"],
    ["(Seller)", "signature"],
    ["By:", "signature"],
    ["Witness signature / date", "signature"],
    ["Buyer's Initials", "initials"],
    ["Date (mm/dd/yyyy)", "date"],
    ["Date signed", "date"],
    ["Print Name of Witness", "name"],
    ["Name:", "name"],
    ["Date of birth", undefined],
    ["Move-in date", undefined],
    ["Address of Seller", undefined],
    ["Name of condominium corporation", undefined],
    ["SIGNED AND DATED at", undefined],
    ["2. The Buyer will pay a deposit of $", undefined],
    ["Owner occupied since:", undefined],
  ] as const)
    assert.equal(kindOf(label), kind, label);
});
