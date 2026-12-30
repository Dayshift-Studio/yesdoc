import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import Stripe from "stripe";
import { fileSealKey, mailCodeSender, memoryMailer, SigningService, SqliteStore } from "@yesdoc/core";
import { createApp } from "../src/app.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { CheckoutNotCreated, stripeGateway, type StripeGateway } from "../src/stripe-gateway.ts";
import { CheckoutChanged, stripePayments } from "../src/stripe-payments.ts";

const account = "acct_fictional";
const owner = "owner";
const now = () => new Date("2026-12-13T18:00:00Z");
const secret = "whsec_" + "synthetic".repeat(4);
const businessKey = "stripe-sandbox-browser-local";
const email = "office@example.test";
async function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-test-pay-"));
  const store = new SqliteStore(":memory:");
  const docs = memoryDocIndex(),
    mailer = memoryMailer();
  const from = "Office <office@example.test>";
  const service = new SigningService({ now, store, sealKey: fileSealKey({ dir }), sender: mailCodeSender(mailer, { from }) });
  const server = createServer();
  t.after(() => {
    server.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const publicUrl = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const { docId } = await service.create({
    yesdoc: 1,
    title: "Garage painting",
    date: "2026-12-13",
    currency: "CAD",
    from: { name: "West End Painting" },
    to: { name: "Lee Martin" },
    signers: [{ id: "client", name: "Lee Martin", email: "lee@example.test" }],
    tax: { bps: 500, label: "GST", number: "000000000 RT0001" },
    parts: [
      { kind: "lines", id: "work", items: [{ id: "paint", text: "Painting", qty: 2, unitCents: 50000 }] },
      {
        kind: "schedule",
        id: "payments",
        title: "Payments",
        steps: [
          { id: "deposit", text: "Deposit", percent: 2500, due: { afterSigning: 0 } },
          { id: "balance", text: "Balance", rest: true, due: { afterSigning: 14 } },
        ],
      },
    ],
  });
  await docs.add(docId, now().toISOString(), owner);
  const { n } = await service.freeze(docId, 1);
  const { challengeId } = await service.requestCode(docId, n);
  const code = /^\s{4}(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
  await service.sign(docId, {
    challengeId,
    code,
    agree: true,
    typedName: "Lee Martin",
    mark: [
      [
        [5, 9],
        [110, 70],
        [250, 25],
      ],
    ],
  });
  const state = () => service.state(docId);
  const creates: any[] = [],
    notices: any[] = [];
  const meta: any = {};
  const charge = {
    id: "ch_1",
    status: "succeeded",
    captured: true,
    amount: 26250,
    amount_captured: 26250,
    payment_method_details: { type: "card" },
    paid: true,
    livemode: false,
    currency: "cad",
    created: Math.floor(now().getTime() / 1000),
  };
  const pi = {
    id: "pi_1",
    amount: 26250,
    amount_received: 26250,
    currency: "cad",
    metadata: meta,
    status: "succeeded",
    latest_charge: charge,
    livemode: false,
  };
  const session: any = {
    id: "cs_test_1",
    metadata: meta,
    payment_status: "unpaid",
    status: "open",
    amount_total: 26250,
    currency: "cad",
    mode: "payment",
    livemode: false,
    payment_intent: pi,
    url: "https://checkout.stripe.com/c/pay/cs_test_1",
  };
  const refund: any = {
    id: "re_1",
    status: "succeeded",
    amount: 10000,
    currency: "cad",
    payment_intent: pi,
    charge: "ch_1",
    created: charge.created,
  };
  const gateway: StripeGateway = {
    createAccount: async () => account,
    ready: async () => true,
    onboard: async () => "https://connect.stripe.com/setup/test",
    checkout: async (input) => {
      creates.push(input);
      meta.yesdoc_attempt = input.attempt;
      return { url: session.url, id: session.id };
    },
    session: async () => session,
    refund: async () => refund,
    intent: async () => pi as any,
    expire: async (merchant, id) => {
      assert.equal(merchant, account);
      assert.equal(id, session.id);
      assert.equal(session.status, "open");
      session.status = "expired";
    },
    verify: stripeGateway("rk_test_" + "x".repeat(24), secret).verify,
  };
  const payments = () =>
    stripePayments({
      store,
      service,
      docs,
      publicUrl,
      now,
      gateway,
      notify: async (event) => {
        notices.push(event);
      },
    });
  server.on(
    "request",
    createApp({ service, store, docs, businessKey, demo: false, now, publicUrl, links: { mailer, from }, stripe: gateway }),
  );
  const manager = payments();
  const enable = async () => {
    await manager.configure(owner, email, "connect", "CA");
    await manager.configure(owner, email, "check", "");
    await manager.configure(owner, email, "enable", "");
  };
  const event = (type = "checkout.session.completed", object: any = session) =>
    ({
      id: "evt_test",
      type,
      account,
      livemode: false,
      created: charge.created,
      data: { object },
    }) as any;
  const complete = () => {
    session.status = "complete";
    session.payment_status = "paid";
  };
  const start = async () => {
    await enable();
    const offer = await manager.offer(await state());
    assert.ok(offer);
    await manager.open(docId, offer.token);
    return offer;
  };
  return {
    manager,
    gateway,
    state,
    payments,
    service,
    store,
    creates,
    notices,
    session,
    pi,
    refund,
    meta,
    event,
    complete,
    enable,
    start,
    docId,
    publicUrl,
    mailer,
  };
}

test("only a confirmed direct charge can issue the one receipt, including delayed, duplicate and out-of-order notifications", async (t) => {
  const x = await setup(t);
  assert.equal(await x.manager.offer(await x.state()), undefined);
  const offer = await x.start();
  assert.equal(offer.amount, 26250);
  assert.equal(offer.step, "deposit");
  assert.equal(x.creates[0].account, account);
  assert.doesNotMatch(JSON.stringify(x.creates), new RegExp(x.docId + "|@|Martin"));
  await x.payments().open(x.docId, offer.token);
  assert.equal(x.creates.length, 1);
  x.session.status = "complete";
  await x.manager.handle(x.event());
  assert.equal((await x.state()).payments, 0);
  assert.equal((await x.manager.offer(await x.state()))?.state, "pending");
  x.complete();
  const success = x.event("checkout.session.async_payment_succeeded");
  await Promise.all([x.payments().handle(success), x.manager.handle({ ...success, id: "evt_duplicate" })]);
  assert.equal((await x.state()).payments, 1);
  assert.equal(x.notices.length, 1);
  assert.equal((await x.state()).stepPayments[0]?.source, "stripe");
  assert.equal(await x.manager.offer(await x.state()), undefined, "no early balance charge");
  await x.manager.handle(x.event("refund.created", x.refund));
  await x.payments().handle(x.event("refund.updated", x.refund));
  await x.manager.handle(success);
  assert.equal((await x.state()).payments, 2);
  assert.equal((await x.manager.offer(await x.state()))?.amount, 10000);
  assert.equal(x.notices.length, 2);
  assert.equal((await x.service.audit(x.docId)).check.ok, true);
});

test("a stale amount, foreign event, or conflicting offline receipt cannot silently pay a job", async (t) => {
  const x = await setup(t);
  const offer = await x.start();
  await assert.rejects(x.manager.open(x.docId, offer.token + "x"));
  x.complete();
  await x.manager.handle({ ...x.event(), account: "acct_other" });
  await x.manager.handle(x.event("checkout.session.completed", { ...x.session, id: "cs_test_other" }));
  assert.equal((await x.state()).payments, 0);
  await x.service.payStep(x.docId, "deposit", { amountCents: 100, method: "cash" });
  await x.manager.handle(x.event());
  assert.equal((await x.state()).payments, 1);
  assert.equal((await x.manager.offer(await x.state()))?.state, "review");
  assert.equal(x.notices.length, 0);
});

test("a receipt recorded during checkout creation stops the outdated redirect and preserves the payment", async t => {
  const x = await setup(t);
  const checkout = x.gateway.checkout;
  x.gateway.checkout = async input => {
    const result = await checkout(input);
    await x.service.payStep(x.docId, "deposit", { amountCents: 100, method: "cash" });
    return result;
  };
  await assert.rejects(x.start(), CheckoutChanged);
  const review = await x.manager.offer(await x.state(), true);
  assert.equal(review?.state, "review");
  assert.ok(review?.hold);
  await x.manager.close(x.docId, review.hold);
  assert.equal((await x.manager.offer(await x.state()))?.amount, 26150);
  assert.equal((await x.state()).payments, 1);
  assert.equal(x.creates.length, 1);
});

test("reopening a checkout cannot return a stale link after the business closes it during the provider call", async t => {
  const x = await setup(t);
  const { token } = await x.start();
  const hold = (await x.manager.offer(await x.state(), true))?.hold;
  assert.ok(hold);
  const session = x.gateway.session;
  x.gateway.session = async (...args) => {
    const old = { ...await session(...args) };
    x.gateway.session = session;
    await x.manager.close(x.docId, hold);
    return old;
  };
  await assert.rejects(x.manager.open(x.docId, token), CheckoutChanged);
  assert.equal(x.session.status, "expired");
  assert.equal(await x.manager.blocked(x.docId, "deposit"), false);
  assert.equal((await x.state()).payments, 0);
  assert.equal(x.creates.length, 1);
});

test("the business opts in, the client pays, only a signed notification issues a receipt, and the frozen PDF stays put", async (t) => {
  const x = await setup(t);
  const get = (path: string, cookie = "") => fetch(x.publicUrl + path, { headers: { cookie }, redirect: "manual" });
  const post = (path: string, fields: Record<string, string>, cookie = "", origin = x.publicUrl) =>
    fetch(x.publicUrl + path, { method: "POST", headers: { origin, cookie }, body: new URLSearchParams(fields), redirect: "manual" });
  const route = "/d/" + x.docId;
  const path = "/business/stripe";
  const pdf = async () => {
    const res = await get(route + "/v/1.pdf");
    assert.equal(res.status, 200);
    return Buffer.from(await res.arrayBuffer());
  };
  assert.equal((await post(path, { action: "connect", country: "CA" })).status, 403);
  assert.doesNotMatch(await (await get(route)).text(), /Pay deposit/);
  const loggedIn = await post("/business/signin", { key: businessKey });
  const ownerCookie = loggedIn.headers.getSetCookie()[0]!.split(";")[0]!;
  assert.equal((await post(path, { action: "connect", country: "CA" }, ownerCookie, "null")).status, 403);
  const connected = await post(path, { action: "connect", country: "CA" }, ownerCookie);
  assert.match(await connected.text(), /https:\/\/connect.stripe.com\/setup\/test/);
  for (const action of ["check", "enable"]) {
    assert.doesNotMatch(await (await get(route)).text(), /Pay deposit/);
    assert.equal((await post(path, { action }, ownerCookie)).headers.get("location"), "/business/bookkeeping#stripe");
  }
  const original = await pdf();
  const page = await (await get(route)).text();
  assert.match(page, /Pay deposit/);
  assert.doesNotMatch(page, /acct_fictional|Record a payment/);
  const token = /name="token" value="([a-f0-9]{64})"/.exec(page)![1]!;
  assert.equal((await post(route + "/checkout", { token: token + "0" })).status, 409);
  assert.equal((await post(route + "/checkout", { token }, "", "https://unrelated.test")).status, 403);
  const next = await post(route + "/checkout", { token, amount: "1", currency: "USD", account: "acct_other" });
  assert.equal(next.status, 200);
  assert.match(await next.text(), /https:\/\/checkout.stripe.com\/c\/pay\/cs_test_1/);
  assert.equal(x.creates[0].amount, 26250);
  assert.equal(x.creates[0].account, account);
  assert.doesNotMatch(JSON.stringify(x.creates), new RegExp(x.docId));
  const cookie = next.headers.getSetCookie().find((s) => s.startsWith("yd_pay_"))!;
  assert.match(cookie, /HttpOnly; SameSite=Lax/);
  const back = new URL(x.creates[0].returnUrl);
  const landing = back.pathname + back.search;
  assert.equal((await get(landing)).headers.get("location"), null);
  const here = (await get(landing, cookie.split(";")[0])).headers.get("location")!;
  assert.equal(here, route + "?checking=" + token.slice(0, 24) + "#checkout");
  const waiting = await (await get(here)).text();
  assert.match(waiting, /Confirmation pending/);
  assert.doesNotMatch(waiting, /Resume checkout|Test payment received/);
  const cancel = new URL(x.creates[0].cancelUrl);
  assert.equal((await get(cancel.pathname + cancel.search, cookie.split(";")[0])).headers.get("location"), route + "#checkout");
  const business = await (await get("/business" + route, ownerCookie)).text();
  assert.doesNotMatch(business, /step\/deposit\/paid/);
  assert.match(business, /Stripe test mode/);
  assert.equal(
    (
      await post(
        "/business" + route + "/step/deposit/paid",
        { amount: "262.50", method: "cash", billingHead: (await x.state()).head.hash },
        ownerCookie,
      )
    ).status,
    400,
  );
  assert.equal((await x.state()).payments, 0);
  await post(path, { action: "pause" }, ownerCookie);
  assert.equal((await post(route + "/checkout", { token })).status, 409);
  x.complete();
  const payload = JSON.stringify(x.event(), null, 2);
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret });
  const webhook = (body: string) =>
    fetch(x.publicUrl + "/api/stripe/webhook", {
      method: "POST",
      headers: { "stripe-signature": signature, "content-type": "application/json" },
      body,
    });
  assert.equal((await webhook(payload + " ")).status, 400);
  assert.equal((await x.state()).payments, 0);
  const before = x.mailer.sent.length;
  assert.equal((await webhook(payload)).status, 200);
  assert.equal((await webhook(payload)).status, 200);
  assert.equal((await x.state()).payments, 1);
  assert.equal(x.mailer.sent.length, before + 1);
  assert.match(x.mailer.sent.at(-1)!.text, /No real money moved/);
  assert.match(x.mailer.sent.at(-1)!.text, /receipt\/1\.pdf/);
  const receipt = await get(route + "/receipt/1.pdf");
  assert.equal(receipt.headers.get("content-type"), "application/pdf");
  assert.equal(
    Buffer.from(await receipt.arrayBuffer())
      .subarray(0, 5)
      .toString(),
    "%PDF-",
  );
  assert.deepEqual(await pdf(), original);
  const paid = await (await get(here)).text();
  assert.doesNotMatch(paid, /Pay deposit|Confirmation pending|acct_fictional|cs_test|pi_1/);
  assert.match(paid, /Download test receipt/);
});

test("a reopened checkout must still match and a disputed charge cannot be credited by a late success", async (t) => {
  const x = await setup(t);
  const offer = await x.start();
  x.session.amount_total++;
  await assert.rejects(x.manager.open(x.docId, offer.token));
  const y = await setup(t);
  await y.start();
  y.complete();
  await y.manager.handle(y.event("charge.dispute.created", { payment_intent: y.pi.id }));
  await y.manager.handle(y.event());
  assert.equal((await y.state()).payments, 0);
  assert.equal((await y.manager.offer(await y.state()))?.state, "review");
});

test("a refund delivered first and another after metadata changes are applied exactly once", async (t) => {
  const x = await setup(t);
  await x.start();
  x.complete();
  await x.manager.handle(x.event("refund.created", x.refund));
  await x.manager.handle(x.event());
  assert.equal((await x.state()).payments, 2);
  delete x.meta.yesdoc_attempt;
  x.refund.id = "re_2";
  await x.payments().handle(x.event("refund.updated", x.refund));
  assert.equal((await x.state()).payments, 3);
  assert.equal(x.notices.length, 3);
});

test("a failed creation releases the step only if Stripe definitely did not create a checkout", async (t) => {
  const x = await setup(t);
  await x.enable();
  const offer = (await x.manager.offer(await x.state()))!;
  x.gateway.checkout = async () => {
    throw new CheckoutNotCreated("inactive");
  };
  await assert.rejects(x.manager.open(x.docId, offer.token));
  assert.equal(await x.manager.blocked(x.docId, offer.step), false);
  let calls = 0;
  x.gateway.checkout = async () => {
    calls++;
    throw Error("connection lost");
  };
  await assert.rejects(x.manager.open(x.docId, offer.token));
  await assert.rejects(x.manager.open(x.docId, offer.token));
  assert.equal(calls, 1);
  assert.equal(await x.manager.blocked(x.docId, offer.step), true);
  assert.equal((await x.state()).payments, 0);
});

test("expired sessions, delayed failures and mismatched charges cannot close a deposit", async (t) => {
  const x = await setup(t);
  const offer = await x.start();
  x.session.status = "expired";
  await x.manager.handle(x.event("checkout.session.expired"));
  assert.equal(await x.manager.blocked(x.docId, "deposit"), false);
  x.session.status = "open";
  x.session.id = "cs_test_2";
  await x.manager.open(x.docId, offer.token);
  assert.notEqual(x.creates[0].attempt, x.creates[1].attempt);
  x.session.status = "complete";
  await x.manager.handle(x.event("checkout.session.async_payment_failed"));
  assert.equal(await x.manager.blocked(x.docId, "deposit"), false);
  x.session.id = "cs_test_3";
  await x.manager.open(x.docId, offer.token);
  x.complete();
  x.pi.latest_charge.amount_captured--;
  await x.manager.handle(x.event());
  assert.equal((await x.manager.offer(await x.state()))?.state, "review");
  assert.equal((await x.state()).payments, 0);
  assert.equal(x.notices.length, 0);
});

test("mobile checkout returns to the original agreement with one receipt and no second charge", async (t) => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch (error) {
    if (process.env.PLAYWRIGHT_MODULE) throw error;
    return t.skip("no browser here");
  }
  const x = await setup(t);
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  t.after(() => browser.close());
  const office = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  office.setDefaultTimeout(8500);
  await office.route("https://connect.stripe.com/**", (route: any) =>
    route.fulfill({
      contentType: "text/html",
      body: '<a href="' + x.publicUrl + '/business/bookkeeping#stripe">Complete test setup</a>',
    }),
  );
  await office.goto(x.publicUrl + "/business/signin");
  await office.locator('input[name="key"]').fill(businessKey);
  await office.locator('input[name="key"]').press("Enter");
  await office.waitForURL(x.publicUrl + "/business");
  await office.goto(x.publicUrl + "/business/bookkeeping#stripe");
  await office.getByRole("button", { name: "Connect Stripe" }).click();
  await office.getByText("Complete test setup").click();
  await office.getByRole("button", { name: "Check status" }).click();
  await office.getByRole("button", { name: "Enable test checkout" }).click();
  await office.getByRole("button", { name: "Pause test checkout" }).waitFor();
  const client = await browser.newPage({ viewport: { width: 390, height: 844 } });
  client.setDefaultTimeout(8500);
  let referred: string | undefined;
  await client.route("https://checkout.stripe.com/**", async (route: any) => {
    referred = route.request().headers().referer;
    const url = x.creates[0].returnUrl;
    await route.fulfill({ contentType: "text/html", body: '<a href="' + url + '">Return to agreement</a>' });
  });
  const url = x.publicUrl + "/d/" + x.docId;
  await client.goto(url + "?signed=1");
  const pay = client.getByRole("button", { name: /Pay deposit/ });
  assert.ok(await pay.isVisible());
  for (const width of [320, 390]) {
    await client.setViewportSize({ width, height: 844 });
    assert.equal(await client.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  }
  const snapshot = async (name: string) => {
    const dir = process.env.YESDOC_TEST_SCREENSHOTS;
    if (dir) await client.screenshot({ path: join(dir, "test-" + name + ".png") });
  };
  await snapshot("checkout");
  const response = client.waitForResponse((r: any) => r.url() === url + "/checkout");
  await pay.click();
  const sent = await response;
  assert.equal(
    sent.status(),
    200,
    JSON.stringify([sent.status(), sent.request().headers().origin, sent.request().headers()["sec-fetch-site"]]),
  );
  await client.getByText("Return to agreement").click();
  assert.ok(!referred?.includes(x.docId));
  await client.getByText(/Confirmation pending/).waitFor();
  assert.equal((await x.state()).payments, 0);
  x.complete();
  await x.manager.handle(x.event());
  await client.reload();
  await client.getByText("Download test receipt").waitFor();
  assert.equal(await pay.count(), 0);
  assert.equal(x.creates.length, 1);
  await client.evaluate(() => window.scrollTo(0, 0));
  await snapshot("receipt");
});

test("only the owner can close an unpaid card checkout to record an e-Transfer, and a payment in progress keeps the hold", async (t) => {
  const x = await setup(t);
  const offer = await x.start();
  const path = "/business/d/" + x.docId;
  const post = (url: string, fields: Record<string, string>, cookie = "") =>
    fetch(x.publicUrl + url, {
      method: "POST",
      headers: { origin: x.publicUrl, cookie },
      redirect: "manual",
      body: new URLSearchParams(fields),
    });
  const cookie = (await post("/business/signin", { key: businessKey })).headers.getSetCookie()[0]!.split(";")[0]!;
  const body = await (await fetch(x.publicUrl + path, { headers: { cookie } })).text();
  assert.match(body, /Close unpaid checkout/);
  const close = path + "/checkout/close";
  const hold = /name="hold" value="([a-f0-9]{64})"/.exec(body)![1]!;
  assert.doesNotMatch(await (await fetch(x.publicUrl + "/d/" + x.docId)).text(), /Close unpaid checkout|name="hold"/);
  assert.equal((await post(close, { hold })).status, 403);
  assert.equal((await post(close, { hold: offer.token }, cookie)).status, 409);
  x.session.status = "complete";
  assert.equal((await post(close, { hold }, cookie)).status, 409);
  assert.equal(await x.manager.blocked(x.docId, offer.step), true);
  x.session.status = "open";
  assert.equal((await post(close, { hold }, cookie)).status, 303);
  assert.equal(x.session.status, "expired");
  assert.equal(await x.manager.blocked(x.docId, offer.step), false);
  const paid = await post(
    path + "/step/deposit/paid",
    { amount: "262.50", method: "e-transfer", billingHead: (await x.state()).head.hash },
    cookie,
  );
  assert.equal(paid.status, 303);
  await x.manager.handle(x.event("checkout.session.expired"));
  assert.equal((await x.state()).payments, 1);
  assert.equal((await x.state()).stepPayments[0]?.method, "e-transfer");
  await assert.rejects(x.manager.open(x.docId, offer.token));
});

test("a checkout from an older signed scope cannot pay a differently priced change order", async (t) => {
  const x = await setup(t);
  const offer = await x.start();
  const original = await x.service.sealedPdf(x.docId);
  const { doc } = await x.service.doc(x.docId);
  const work = doc.parts.find((p) => p.kind === "lines");
  assert.ok(work && work.kind === "lines");
  work.items[0]!.unitCents = 60000;
  const { rev } = await x.service.proposeChange(x.docId, doc, "Add a coat");
  await assert.rejects(x.manager.open(x.docId, offer.token));
  const { n } = await x.service.freeze(x.docId, rev);
  const { challengeId } = await x.service.requestCode(x.docId, n);
  const code = /^\s{4}(\d{6})$/m.exec(x.mailer.sent.at(-1)!.text)![1]!;
  await x.service.sign(x.docId, {
    challengeId,
    code,
    agree: true,
    typedName: "Lee Martin",
    mark: [
      [
        [5, 9],
        [110, 70],
        [250, 25],
      ],
    ],
  });
  x.complete();
  await x.manager.handle(x.event());
  assert.equal((await x.state()).payments, 0);
  assert.equal((await x.manager.offer(await x.state()))?.state, "review");
  assert.deepEqual(await x.service.sealedPdf(x.docId, 1), original);
  assert.equal((await x.service.obligations(x.docId))?.steps[0]?.leftCents, 31500);
});
