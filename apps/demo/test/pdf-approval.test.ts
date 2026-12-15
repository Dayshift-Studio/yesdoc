import assert from "node:assert/strict";
import test from "node:test";
import { freezeDoc, type DocInput } from "@yesdoc/core";

import { FormError } from "../src/draft-form.ts";
import { pdfApproval } from "../src/pdf-approval.ts";

const base: DocInput = {
  yesdoc: 1, title: "Approval for invoice 128", date: "2026-12-14", currency: "CAD",
  from: { name: "Example Fence", email: "office@example.test" }, to: { name: "Jo and Pat" },
  signers: [
    { id: "jo", name: "Jo", email: "jo@example.test", order: 1 },
    { id: "pat", name: "Pat", email: "pat@example.test", order: 2 },
  ],
  cc: [{ email: "records@example.test" }], expiresAt: "2027-01-15T00:00:00Z",
  parts: [{ kind: "text", id: "summary", text: "Sign the attached PDF." }],
  form: { pdf: "a".repeat(64), places: [] },
};
const gate = { text: "Cedar gate", qty: 2, unitCents: 60000 };
const pricing = {
  currency: "USD", items: [gate, { text: "Hinges", qty: 1, unitCents: 810 }],
  tax: { label: "GST", bps: 500 }, totalCents: 126851,
};

test("PDF approval freezes the reviewed work, half-cent tax and terms without the uploaded form", () => {
  const input = pdfApproval({
    pricing, note: "Check the gate width.", client: "Example Homes", terms: "Staining excluded.\nRemoval included.",
    brand: "b".repeat(64), parts: base.parts, form: base.form, signers: base.signers, cc: base.cc, from: { name: "Other" },
  }, base);
  assert.ok(!("form" in input) && !("brand" in input) && !("id" in input));
  assert.equal(input.to.name, "Example Homes");
  for (const key of ["title", "date", "from", "signers", "cc", "expiresAt"] as const) assert.deepEqual(input[key], base[key]);
  const { frozen } = freezeDoc({ ...input, id: "test" }, {}, 1);
  assert.equal(frozen.currency, "USD");
  assert.equal(frozen.subtotalCents, 120810);
  assert.equal(frozen.taxCents, 6041);
  assert.equal(frozen.taxLabel, "GST");
  assert.equal(frozen.totalCents, pricing.totalCents);
  assert.deepEqual(frozen.parts.map(part => part.kind === "lines" ? part.lines.map(line => line.text) : "text" in part && part.text),
    ["Check the gate width.", ["Cedar gate", "Hinges"], "Terms", "Staining excluded.\nRemoval included."]);
  assert.ok(base.form);
  assert.equal(base.to.name, "Jo and Pat");
});

test("without tax or optional text the approval keeps the base client and only the priced lines", () => {
  const input = pdfApproval({ pricing: { currency: "CAD", items: [gate], totalCents: 120000 }, client: " ", note: "", terms: "" }, base);
  assert.deepEqual(input.to, base.to);
  assert.deepEqual(input.parts.map(part => part.kind), ["lines"]);
  const { frozen } = freezeDoc({ ...input, id: "test" }, {}, 1);
  assert.equal(frozen.taxCents, 0);
  assert.equal(frozen.totalCents, 120000);
});

test("prices must be complete and match the agreement to the cent", () => {
  const reject = (patch: Record<string, unknown>, message: RegExp) =>
    assert.throws(() => pdfApproval({ pricing: { ...pricing, ...patch } }, base), error => error instanceof FormError && message.test(error.message));
  for (const value of [undefined, null, "USD", []]) assert.throws(() => pdfApproval({ pricing: value }, base), FormError);
  for (const currency of [undefined, "EUR", "usd"]) reject({ currency }, /currency|CAD/i);
  for (const items of [null, [], [null], Array(201).fill(gate), [{ ...gate, text: " " }], [{ ...gate, text: "x".repeat(501) }]])
    reject({ items }, /line/i);
  for (const amount of [undefined, null, "1", true, 0, -1, 1.25, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    reject({ totalCents: amount }, /total/i);
    reject({ items: [{ ...gate, qty: amount }] }, /quantity/i);
    reject({ items: [{ ...gate, unitCents: amount }] }, /price/i);
  }
  for (const tax of [null, [], {}, { label: "", bps: 500 }, { label: "GST", bps: "500" }, { label: "GST", bps: 10001 }])
    reject({ tax }, /tax/i);
  reject({ totalCents: 126850 }, /total/i);
  reject({ items: [{ ...gate, unitCents: Number.MAX_SAFE_INTEGER }] }, /large/i);
  reject({ items: [{ ...gate, unitCents: 10 ** 13 }] }, /large/i);
});

test("PDF approval rejects invalid text, ambiguous prices and duplicate recipients", () => {
  for (const patch of [{ note: ["message"] }, { terms: { text: "terms" } }, { client: 42 }, { terms: "x".repeat(20001) },
    { note: "x".repeat(2001) }, { client: "x".repeat(501) }, { terms: "hidden\u200btext" }])
    assert.throws(() => pdfApproval({ pricing, ...patch }, base), FormError);
  assert.throws(() => pdfApproval({ pricing: { ...pricing, discount: 100 } }, base), FormError);
  const signers = base.signers.map(person => ({ ...person, email: "same@example.test" }));
  assert.throws(() => pdfApproval({ pricing }, { ...base, signers }), FormError);
});

test("approval never accepts a shortened identity, filtered recipient or discarded signing order", () => {
  const [first, second] = base.signers;
  const fields = {
    pricing, title: base.title, fromName: base.from.name, fromEmail: base.from.email, expiresAt: base.expiresAt,
    signers: [{ ...first, name: " Jo ", email: " jo@example.test " }, second], cc: base.cc,
  };
  assert.deepEqual(pdfApproval(fields, base).signers, base.signers);
  for (const patch of [
    { title: " " }, { title: "a".repeat(201) }, { fromName: false }, { fromName: "a".repeat(121) },
    { fromEmail: 2 }, { expiresAt: "x".repeat(65) }, { signers: null }, { signers: [] },
    { signers: [...base.signers, {}] }, { cc: [...base.cc!, {}] }, { cc: "records@example.test" },
    { cc: [{ ...base.cc![0], name: "x".repeat(121) }] }, { cc: [{ email: " " }] },
  ]) assert.throws(() => pdfApproval({ ...fields, ...patch }, base), FormError);
  for (const signer of [null, {}, { name: "Jo" }, { email: "jo@example.test" }, { ...first, name: "x".repeat(121) },
    { ...first, order: "1" }, { ...first, order: 0 }, { ...first, id: "not valid" }])
    assert.throws(() => pdfApproval({ ...fields, signers: [signer, second] }, base), FormError);
});
