import assert from "node:assert/strict";
import test from "node:test";
import type { DocState, Obligation, Obligations, StepPayment } from "@yesdoc/core";
import { booksPage } from "../src/bookkeeping.ts";
import { obligationsList, type CheckoutView } from "../src/views.ts";

const state = { docId: "signed-job", status: "signed", signed: { n: 1 }, head: { hash: "head" } } as DocState;
const deposit: Obligation = { id: "deposit", part: "terms", text: "Deposit", cents: 120000, leftCents: 80000, status: "open" };
const due: Obligations = { steps: [deposit], next: deposit };
const checkout: CheckoutView = { state: "ready", step: "deposit", label: "Deposit", amount: 80000, token: "opaque-test-token" };

test("only an eligible signer sees the test checkout above the schedule, posting just the offer token", () => {
  const page = obligationsList(state, due, "CAD", { checkout }).text;
  assert.match(page, /Stripe test mode/i);
  assert.match(page, /No real money/i);
  assert.match(page, /Pay deposit.*\$800\.00 CAD/);
  assert.match(page, /e-Transfer/);
  const form = /<form[^>]+action="\/d\/signed-job\/checkout"[^>]*>[\s\S]*?<\/form>/.exec(page);
  assert.ok(form && form.index < page.indexOf("View schedule details"));
  assert.match(form[0], /method="post"/);
  assert.match(form[0], /name="token" value="opaque-test-token"/);
  assert.equal(form[0].match(/name=/g)?.length, 1);
  assert.doesNotMatch(page, /Record a payment/);
  const ordinary = obligationsList(state, due, "CAD").text;
  assert.doesNotMatch(ordinary, /Stripe|checkout|test mode/);
  const sender = obligationsList(state, due, "CAD", { checkout, business: true }).text;
  assert.match(sender, /Record a payment/);
  assert.doesNotMatch(sender, /opaque-test-token|\/checkout/);
  const escaped = obligationsList(state, due, "USD", { checkout: { ...checkout, label: "<img src=x>", token: '" onload="bad' } }).text;
  assert.doesNotMatch(escaped, /<img| onload="bad/);
  assert.match(escaped, /\$800\.00 USD/);
});

test("waiting for Stripe or reviewing a mismatch never offers another payment or implies success", () => {
  for (const status of ["pending", "review"] as const) {
    for (const business of [true, false]) {
      const html = obligationsList(state, due, "CAD", { checkout: { ...checkout, state: status }, business }).text;
      assert.doesNotMatch(html, /Record a payment|opaque-test-token|\/checkout|>Paid /);
      assert.match(html, /Stripe test mode/i);
      assert.match(html, status === "pending" ? /pending/i : /review/i);
    }
  }
});

test("the business handles processor refunds through Stripe and can still record an offline refund", () => {
  const card: StepPayment = { kind: "payment", method: "card", amountCents: 120000, source: "stripe",
    step: "deposit", p: 1, at: "2026-12-13T16:00:00Z", paidOn: "2026-12-13" };
  const paid: Obligation = { ...deposit, leftCents: 0, status: "paid", payments: [card] };
  const job = (business: boolean) => obligationsList(state, { steps: [paid] }, "CAD", { business }).text;
  assert.match(job(true), /refund.*Stripe/i);
  assert.doesNotMatch(job(true), /Record a refund/);
  assert.doesNotMatch(job(false), /refund.*Stripe|Record a refund/i);
  paid.payments = [{ ...card, amountCents: 50000 }, { ...card, p: 2, method: "cash", source: "recorded", amountCents: 70000 }];
  assert.match(job(true), /Record a refund/);
  assert.match(job(true), /\$500\.00/);
  assert.match(job(true), /\$700\.00/);
});

test("Bookkeeping has Stripe controls only on the test installation, scoped to account status", () => {
  const now = new Date("2026-12-13T12:00:00Z");
  assert.doesNotMatch(booksPage({ revision: 0 }, now).text, /stripe/i);
  for (const mode of ["off", "setup", "ready", "paused"] as const) {
    const html = booksPage({ revision: 0 }, now, undefined, undefined, undefined, mode).text;
    const section = /<section[^>]+id="stripe"[^>]*>[\s\S]*?<\/section>/.exec(html)?.[0];
    assert.ok(section);
    assert.match(section, /method="post" action="\/business\/stripe"/);
    assert.match(section, /No real money/i);
    const actions = Array.from(section.matchAll(/name="action" value="([a-z]+)"/g), m => m[1]);
    assert.deepEqual(actions, { off: ["connect"], setup: ["connect", "check"], ready: ["pause"], paused: ["enable"] }[mode]);
    if (mode === "off") assert.match(section, /name="country"[\s\S]*value="CA"[\s\S]*value="US"/);
    else assert.doesNotMatch(section, /name="country"/);
  }
});
