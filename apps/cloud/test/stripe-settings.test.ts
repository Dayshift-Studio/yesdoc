import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { once } from "node:events";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileSealKey } from "@yesdoc/core";
import { cloudApp, SettingError } from "../src/app.ts";

const dir = mkdtempSync(join(tmpdir(), "yesdoc-stripe-settings-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));
await fileSealKey({ dir }).identity();
const fake = () => randomBytes(24).toString("hex");
const config = {
  YESDOC_PUBLIC_URL: "http://127.0.0.1:8181", YESDOC_BUSINESS_KEY: fake(), YESDOC_STORE_KEY: fake(),
  YESDOC_SEAL_PEM: readFileSync(join(dir, "seal.pem"), "utf8"), YESDOC_TIMESTAMP_URL: "off",
  YESDOC_DEMO_SHOW_CODE: "1", CONVEX_URL: "http://127.0.0.1:3210", YESDOC_STRIPE_SANDBOX_CONVEX_URL: "http://127.0.0.1:3210",
  YESDOC_STRIPE_SANDBOX: "1", YESDOC_STRIPE_KEY: "rkcs_test_" + fake(), YESDOC_STRIPE_WEBHOOK_SECRET: "whsec_" + fake(),
};
const preview = {
  VERCEL_ENV: "preview", VERCEL_URL: "yesdoc-testing-d61.vercel.app", YESDOC_PUBLIC_URL: "https://yesdoc-testing-d61.vercel.app",
  CONVEX_URL: "https://fake-test-123.convex.cloud", YESDOC_STRIPE_SANDBOX_CONVEX_URL: "https://fake-test-123.convex.cloud",
  CONVEX_DEPLOYMENT: "dev:fake-test-123",
};
const app = (overrides: NodeJS.ProcessEnv) => cloudApp({ ...config, ...overrides }, { static: {}, verify: {}, schema: "{}" }, {
  query: async () => null, mutation: async () => assert.fail("Read-only settings check"),
});

test("Sandbox rejects unsafe settings without exposing credentials", () => {
  for (const overrides of [
    { YESDOC_STRIPE_KEY: "sk_live_" + fake() }, { YESDOC_STRIPE_KEY: undefined }, { YESDOC_STRIPE_WEBHOOK_SECRET: undefined },
    { YESDOC_STRIPE_WEBHOOK_SECRET: fake() }, { YESDOC_DEMO_SHOW_CODE: undefined }, { YESDOC_DEMO_SHOW_CODE: "0" },
    { YESDOC_SMTP_URL: "smtp://localhost:2525", YESDOC_MAIL_FROM: "demo@example.test" },
    { YESDOC_RESEND_API_KEY: fake(), YESDOC_MAIL_FROM: "demo@example.test" }, { YESDOC_ACCOUNTS: "1" },
    { VERCEL_ENV: "production" }, { YESDOC_PUBLIC_URL: "https://yesdoc.app" },
    { YESDOC_PUBLIC_URL: "http://localhost.evil.test" }, { YESDOC_PUBLIC_URL: "https://another.vercel.app" },
    { YESDOC_STRIPE_SANDBOX_CONVEX_URL: undefined }, { CONVEX_DEPLOYMENT: "prod:production-123" },
    { ...preview, VERCEL_ENV: "production" }, { ...preview, VERCEL_TARGET_ENV: "production" },
    { ...preview, VERCEL_URL: "yesdoc.app", YESDOC_PUBLIC_URL: "https://yesdoc.app" },
    { ...preview, VERCEL_URL: "other.vercel.app" }, { ...preview, CONVEX_DEPLOYMENT: "prod:fake-test-123" },
    { ...preview, CONVEX_DEPLOYMENT: "dev:decoy-123" }, { ...preview, CONVEX_DEPLOYMENT: undefined },
    { ...preview, YESDOC_STRIPE_SANDBOX_CONVEX_URL: "https://another-123.convex.cloud" },
    { ...preview, CONVEX_URL: config.CONVEX_URL, YESDOC_STRIPE_SANDBOX_CONVEX_URL: config.CONVEX_URL },
  ]) {
    assert.throws(() => app(overrides), (error: unknown) => error instanceof SettingError &&
      !error.message.includes(overrides.YESDOC_STRIPE_KEY ?? config.YESDOC_STRIPE_KEY) &&
      !error.message.includes(config.YESDOC_STRIPE_WEBHOOK_SECRET), Object.keys(overrides).join(","));
  }
});

test("Sandbox accepts a dedicated Convex deployment on the matching preview host", () => {
  assert.doesNotThrow(() => app(preview));
  assert.doesNotThrow(() => app({ ...preview, CONVEX_DEPLOYMENT: "preview:fake-test-123", YESDOC_STRIPE_KEY: "sk_test_" + fake() }));
});

test("Only the business key holder sees setup in an explicitly enabled demo", async t => {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const origin = "http://127.0.0.1:" + addr.port;
  for (const flag of [undefined, "0", "1"]) {
    const handler = app({ YESDOC_PUBLIC_URL: origin, YESDOC_STRIPE_SANDBOX: flag,
      ...(flag === "1" ? {} : { VERCEL_ENV: "production", YESDOC_STRIPE_KEY: "ignored" }) });
    server.on("request", handler);
    const books = origin + "/business/bookkeeping";
    const signedOut = await fetch(books, { redirect: "manual" });
    assert.equal(signedOut.headers.get("location"), "/business/signin");
    const check = await fetch(origin + "/business/stripe", {
      method: "POST", headers: { origin }, body: new URLSearchParams({ action: "check" }), redirect: "manual",
    });
    assert.equal(check.status, 403);
    const signedIn = await fetch(origin + "/business/signin", {
      method: "POST", headers: { origin }, body: new URLSearchParams({ key: config.YESDOC_BUSINESS_KEY }), redirect: "manual",
    });
    const cookie = signedIn.headers.getSetCookie()[0]?.split(";")[0];
    assert.ok(cookie);
    const page = await fetch(books, { redirect: "manual", headers: { cookie } });
    assert.equal(page.status, 200);
    const body = await page.text();
    assert.equal(body.includes('action="/business/stripe"'), flag === "1");
    if (flag === "1") assert.match(body, /Connect Stripe/);
    for (const value of [config.YESDOC_STRIPE_KEY, config.YESDOC_STRIPE_WEBHOOK_SECRET, config.YESDOC_STORE_KEY]) assert.ok(!body.includes(value));
    server.off("request", handler);
  }
});
