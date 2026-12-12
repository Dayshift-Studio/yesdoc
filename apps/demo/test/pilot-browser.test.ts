import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { fileSealKey, mailCodeSender, memoryMailer, SigningService, SqliteStore } from "@yesdoc/core";
import { memoryAccounts } from "../src/accounts.ts";
import { createApp } from "../src/app.ts";
import { memoryDocIndex } from "../src/docs.ts";

test("on mobile, See pricing and Solo lead to a verified pilot signup and the sender workspace", async (t) => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch {
    return t.skip("no browser here");
  }
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-pilot-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteStore(":memory:");
  const mailer = memoryMailer();
  const from = "YesDoc <pilot@example.test>";
  const service = new SigningService({ store, sealKey: fileSealKey({ dir }), sender: mailCodeSender(mailer, { from }) });
  const server = createServer((req, res) => void app(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const app = createApp({
    service, store, publicUrl: base, docs: memoryDocIndex(), businessKey: "pilot-local-only-test",
    pilot: true, accounts: memoryAccounts(), demo: false, links: { mailer, from },
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  await page.route("**/*", (route: any) => route.request().url().startsWith(base + "/") ? route.continue() : route.abort());
  const fits = async () => {
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), page.url());
  };

  await page.goto(base + "/");
  await page.getByRole("link", { name: "See pricing", exact: true }).click();
  await page.waitForURL(base + "/pricing");
  await fits();
  const solo = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Solo", exact: true }) });
  await solo.getByRole("link", { name: /Join the free pilot/ }).click();
  await page.waitForURL(base + "/pilot?plan=solo");
  await fits();
  const email = "jess@hey.example.test";
  const form = page.locator("main form");
  const submit = async (status: number) => {
    const response = page.waitForResponse((res: any) => res.url() === base + "/pilot?plan=solo" && res.request().method() === "POST");
    await form.getByRole("button").click();
    assert.equal((await response).status(), status);
  };
  await form.locator("input[name=email]").fill(email);
  await submit(200);
  const verification = form.locator("input[name=code]");
  await verification.waitFor();
  await fits();
  const message = mailer.sent.at(-1)!;
  assert.equal(message.to, email);
  const digits = /\b(\d{3}) (\d{3})\b/.exec(message.subject);
  assert.ok(digits);
  await verification.fill(digits[1]! + digits[2]!);
  await submit(303);
  await page.waitForURL(base + "/pilot");
  await fits();
  const confirmation = page.getByRole("main");
  assert.ok((await confirmation.innerText()).includes(email));
  await confirmation.locator('a[href="/business/build"], a[href="/business"]').first().click();
  await page.waitForURL((url: URL) => url.pathname === "/business" || url.pathname.startsWith("/business/build"));
});
