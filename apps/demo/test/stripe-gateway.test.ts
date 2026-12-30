import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import Stripe from "stripe";

import { CheckoutNotCreated, stripeGateway } from "../src/stripe-gateway.ts";

// Exercise the real SDK serializer, headers and webhook signature verification
// with a local fetch substitute. Nothing in this test contacts Stripe.
const account = "acct_Example";
const base = "https://pilot.example.test";
const returnUrl = base + "/payment/status";
const cancelUrl = base + "/payment/canceled";
const secret = "whsec_" + randomBytes(24).toString("hex");
const key = "rk_test_" + randomBytes(24).toString("hex");
const accountResponse = {
  id: account, object: "v2.core.account", dashboard: "full", livemode: false,
  defaults: { responsibilities: { fees_collector: "stripe", losses_collector: "stripe" } },
  configuration: { merchant: { applied: true, capabilities: { card_payments: { status: "active" } } } },
};
const attempt = randomBytes(24).toString("hex");
const checkout = { account, attempt, createdAt: Math.floor(Date.now() / 1000), amount: 123750, currency: "CAD", returnUrl, cancelUrl };
const session = {
  object: "checkout.session", id: "cs_test_Example", livemode: false, url: "https://checkout.stripe.com/c/pay/cs_test_Example",
  status: "open", payment_status: "unpaid",
  amount_total: checkout.amount, currency: "cad", mode: "payment", metadata: { yesdoc_attempt: attempt },
};

function stub(...responses: object[]) {
  const calls: { path: string; query: URLSearchParams; method: string; body: string; headers: Headers }[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    const request = new Request(url, init);
    const path = new URL(request.url);
    assert.equal(path.origin, "https://api.stripe.com");
    calls.push({ path: path.pathname, query: path.searchParams, method: request.method, body: await request.text(), headers: request.headers });
    const response = responses.shift();
    assert.ok(response, "unexpected request");
    if (response instanceof Error) throw response;
    return response instanceof Response ? response : Response.json(response);
  };
  return { gateway: stripeGateway(key, secret, fetcher), calls };
}

test("Stripe sandbox onboarding creates a merchant using v2 and checks responsibility settings and capabilities each time", async () => {
  const link = { object: "v2.core.account_link", account, livemode: false, url: "https://accounts.stripe.com/r/acct_example#test" };
  const { gateway, calls } = stub(accountResponse, link, accountResponse, { ...accountResponse, closed: true },
    { ...accountResponse, configuration: { merchant: { applied: true, capabilities: { card_payments: { status: "restricted" } } } } },
    { ...accountResponse, defaults: { responsibilities: { losses_collector: "application" } } });
  const email = "builder@example.test";
  assert.equal(await gateway.createAccount({ email, country: "CA", key: attempt }), account);
  const create = calls[0]!;
  assert.equal(create.method, "POST");
  assert.equal(create.path, "/v2/core/accounts");
  assert.equal(create.headers.get("idempotency-key"), attempt);
  const config = JSON.parse(create.body);
  assert.equal(config.contact_email, email);
  assert.equal(config.dashboard, "full");
  assert.equal(config.identity.country, "ca");
  assert.deepEqual(config.defaults.responsibilities, { fees_collector: "stripe", losses_collector: "stripe" });
  assert.deepEqual(config.configuration, { merchant: { capabilities: { card_payments: { requested: true } } } });
  assert.equal(await gateway.onboard(account, returnUrl, cancelUrl), link.url);
  assert.equal(calls[1]!.path, "/v2/core/account_links");
  assert.deepEqual(JSON.parse(calls[1]!.body), {
    account, use_case: { type: "account_onboarding", account_onboarding: { return_url: returnUrl, refresh_url: cancelUrl } },
  });
  assert.equal(await gateway.ready(account), true);
  assert.equal(calls[2]!.path, "/v2/core/accounts/" + account);
  assert.match(calls[2]!.query.toString(), /configuration\.merchant/);
  assert.equal(await gateway.ready(account), false);
  assert.equal(await gateway.ready(account), false);
  assert.equal(await gateway.ready(account), false);
});

test("a direct Checkout charges exactly the signed cents, with a stable idempotency key and no buyer or agreement data", async () => {
  const { gateway, calls } = stub(accountResponse, session, accountResponse, session);
  assert.deepEqual(await gateway.checkout(checkout), { id: session.id, url: session.url });
  await gateway.checkout(checkout);
  const first = calls[1]!;
  assert.equal(first.path, "/v1/checkout/sessions");
  assert.equal(first.headers.get("stripe-account"), account);
  assert.equal(first.headers.get("idempotency-key"), attempt);
  assert.equal(calls[3]!.body, first.body);
  const form = new URLSearchParams(first.body);
  assert.equal(form.get("mode"), "payment");
  assert.equal(form.get("metadata[yesdoc_attempt]"), attempt);
  assert.equal(form.get("payment_intent_data[metadata][yesdoc_attempt]"), attempt);
  assert.equal(form.get("line_items[0][price_data][currency]"), "cad");
  assert.equal(form.get("line_items[0][price_data][unit_amount]"), "123750");
  assert.equal(form.get("line_items[0][quantity]"), "1");
  assert.equal(form.get("adaptive_pricing[enabled]"), "false");
  assert.equal(form.get("success_url"), returnUrl);
  assert.equal(form.get("cancel_url"), cancelUrl);
  assert.equal(form.get("expires_at"), String(checkout.createdAt + 3600));
  assert.match(form.get("integration_identifier")!, /^[a-z_-]+[a-z]{8}$/);
  assert.doesNotMatch(first.body, /automatic_tax|payment_method_types|transfer_data|application_fee|customer_email/);
});

test("Stripe retrieval uses the connected account and the canonical charge and payment records", async () => {
  const intent = { object: "payment_intent", id: "pi_Example", livemode: false };
  const refund = { object: "refund", id: "re_Example", payment_intent: intent };
  const { gateway, calls } = stub(session, refund, intent);
  assert.equal((await gateway.session(account, session.id)).id, session.id);
  assert.equal((await gateway.refund(account, refund.id)).id, refund.id);
  assert.equal((await gateway.intent(account, intent.id)).id, intent.id);
  for (const request of calls) {
    assert.equal(request.method, "GET");
    assert.equal(request.headers.get("stripe-account"), account);
  }
  assert.deepEqual(calls.map(request => [...request.query.values()]), [["payment_intent.latest_charge"], ["payment_intent"], ["latest_charge"]]);
});

test("a checkout link is released only for its exact amount, currency and attempt", async () => {
  const { gateway, calls } = stub(accountResponse, { ...session, currency: "usd" });
  await gateway.checkout({ ...checkout, currency: "USD" });
  assert.equal(new URLSearchParams(calls[1]!.body).get("line_items[0][price_data][currency]"), "usd");
  for (const mismatch of [{ amount_total: checkout.amount + 1 }, { currency: "usd" },
    { status: "complete" }, { status: "expired" }, { payment_status: "paid" },
    { metadata: { yesdoc_attempt: "other" } }, { mode: "subscription" }]) {
    const bad = stub(accountResponse, { ...session, ...mismatch });
    await assert.rejects(bad.gateway.checkout(checkout), (e: unknown) => e instanceof Error && !(e instanceof CheckoutNotCreated));
  }
});

test("only preflight failures or definitive Stripe parameter errors signal that this call created no session", async () => {
  const failure = (status: number, type: string, code?: string) =>
    Response.json({ error: { type, code, message: "Fixture" } }, { status, headers: { "stripe-should-retry": "false" } });
  for (const response of [{ ...accountResponse, closed: true }, failure(503, "api_error")]) {
    const { gateway, calls } = stub(response);
    await assert.rejects(gateway.checkout(checkout), CheckoutNotCreated);
    assert.deepEqual(calls.map(item => item.method), ["GET"]);
  }
  const { gateway, calls } = stub();
  await assert.rejects(gateway.checkout({ ...checkout, amount: 0 }), CheckoutNotCreated);
  assert.equal(calls.length, 0);
  for (const code of ["parameter_missing", "parameter_unknown", "parameter_invalid_integer", "amount_too_small"]) {
    const invalid = stub(accountResponse, failure(400, "invalid_request_error", code));
    await assert.rejects(invalid.gateway.checkout(checkout), CheckoutNotCreated);
    assert.deepEqual(invalid.calls.map(item => item.method), ["GET", "POST"]);
  }
  for (const response of [
    failure(400, "invalid_request_error"), failure(400, "idempotency_error", "parameter_missing"),
    failure(409, "invalid_request_error", "idempotency_key_in_use"), failure(429, "rate_limit_error"), failure(500, "api_error"),
    new Error("Connection lost after submitting the request"),
  ]) {
    const unknown = stub(accountResponse, response);
    await assert.rejects(unknown.gateway.checkout(checkout), (e: unknown) => e instanceof Stripe.errors.StripeError && !(e instanceof CheckoutNotCreated));
    assert.deepEqual(unknown.calls.map(item => item.method), ["GET", "POST"]);
  }
});

test("onboarding only redirects to Stripe for the requested merchant", async () => {
  const link = { account, livemode: false, url: "https://connect.stripe.com/setup/example" };
  assert.equal(await stub(link).gateway.onboard(account, returnUrl, cancelUrl),link.url);
  for (const mismatch of [{ account: "acct_Other" }, { url: "https://connect.stripe.com@wrong.example.test/" }, { livemode: true }]) {
    const { gateway } = stub({ ...link, ...mismatch });
    await assert.rejects(gateway.onboard(account, returnUrl, cancelUrl));
  }
});

test("the test gateway rejects live keys, unsafe redirects and invalid amounts without charging", async () => {
  for (const bad of ["", "rk_live_" + attempt, "sk_live_" + attempt, "other"]) assert.throws(() => stripeGateway(bad, secret));
  assert.throws(() => stripeGateway(key, ""));
  assert.doesNotThrow(() => stripeGateway("rkcs_test_" + attempt, secret));
  const { gateway, calls } = stub(accountResponse, { ...session, url: "https://checkout.stripe.com.invalid/pay" }, accountResponse, { ...session, livemode: true }, { ...accountResponse, closed: true });
  for (const input of [{ amount: 0 }, { amount: 99.9 }, { currency: "EUR" }, { account: "" }, { attempt: "" },
    { returnUrl: "https://yesdoc.app/return" }, { cancelUrl: "http://external.example.test/" }]) {
    await assert.rejects(gateway.checkout({ ...checkout, ...input }));
  }
  assert.equal(calls.length, 0);
  await assert.rejects(gateway.checkout(checkout));
  await assert.rejects(gateway.checkout(checkout));
  await assert.rejects(gateway.checkout(checkout));
  assert.equal(calls.length, 5);
});

test("only original signed sandbox webhook bytes are accepted", () => {
  const { gateway } = stub();
  const payload = JSON.stringify({ object: "event", id: "evt_Example", account, livemode: false, type: "checkout.session.completed", data: { object: session } });
  function header(text: string, timestamp?: number) {
    return Stripe.webhooks.generateTestHeaderString({ payload: text, secret, timestamp });
  }
  const signed = header(payload);
  assert.equal(gateway.verify(Buffer.from(payload), signed).id, "evt_Example");
  assert.throws(() => gateway.verify(Buffer.from(payload + " "), signed));
  assert.throws(() => gateway.verify(Buffer.from(payload), header(payload, Math.floor(Date.now() / 1000) - 600)));
  assert.throws(() => gateway.verify(Buffer.from(payload), header(payload, Math.floor(Date.now() / 1000) + 600)));
  const live = JSON.stringify({ ...JSON.parse(payload), livemode: true });
  assert.throws(() => gateway.verify(Buffer.from(live), header(live)));
});

test("closing a checkout uses the connected account and requires an expired unpaid response", async () => {
  const expired = {...session,status:"expired",payment_status:"unpaid"};
  const {gateway,calls} = stub(expired,{...expired,payment_status:"paid"},{...expired,id:"cs_test_other"});
  await gateway.expire(account,session.id);
  assert.equal(calls[0]!.path,"/v1/checkout/sessions/"+session.id+"/expire");
  assert.equal(calls[0]!.method,"POST");
  assert.equal(calls[0]!.headers.get("stripe-account"),account);
  await assert.rejects(gateway.expire(account,session.id));
  await assert.rejects(gateway.expire(account,session.id));
});
