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
import { createAssistant } from "../src/assemble.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { memoryWaitingSends } from "../src/sends.ts";

test("a new sender can verify their email, start drafting and send a sample only to themselves on phones and laptops", async (t) => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch {
    return t.skip("no browser here");
  }
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-entry-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const store = new SqliteStore(":memory:");
  const mailer = memoryMailer();
  const from = "YesDoc <hello@example.test>";
  const service = new SigningService({ store, sealKey: fileSealKey({ dir }), sender: mailCodeSender(mailer, { from }) });
  const server = createServer((req, res) => void app(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const app = createApp({
    service, store, docs: memoryDocIndex(), businessKey: "local-entry-key", publicUrl: base,
    connectorKey: "a-local-connector-key-of-24-chars", accounts: memoryAccounts(), demo: false,
    links: { mailer, from }, openSend: { sends: memoryWaitingSends() },
    assistant: createAssistant({ apiKey: "local", fetch: async () => { throw new Error("No model calls"); } }),
    log: () => {},
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const width of [320, 390, 900, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 830 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    await page.route("**/*", (route: any) => route.request().url().startsWith(base + "/") ? route.continue() : route.abort());
    const fits = async () => {
      await page.evaluate(() => document.fonts.ready);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), page.url());
    };
    const email = `new-sender-${width}@example.test`;
    await page.goto(base + "/business/build");
    assert.doesNotMatch(await page.locator("body").innerText(), /this install/i);
    await page.getByText("Admin sign-in", { exact: true }).click();
    assert.ok(await page.locator('input[name="key"]').isVisible());
    await page.getByText("Admin sign-in", { exact: true }).click();
    await fits();
    await page.locator('input[name=email]').fill(email);
    await page.getByRole("button", { name: "Email me a code" }).click();
    const box = page.locator('input[autocomplete="one-time-code"]');
    await box.waitFor();
    await fits();
    assert.ok(await page.getByRole("link", { name: "Change email" }).isVisible());
    assert.equal(mailer.sent.at(-1)?.to, email);
    const code = /\d{3} \d{3}/.exec(mailer.sent.at(-1)!.subject)![0]!;
    await box.fill(code);
    await page.waitForURL(base + "/business/build");
    await fits();
    const entry = page.getByRole("button", { name: /Describe the job/ });
    assert.ok(await entry.isVisible());
    assert.ok(await page.getByRole("main").getByRole("link", { name: /Upload a PDF/ }).isVisible());
    const quote = page.getByRole("main").getByRole("link", { name: /Quote a job/ });
    assert.equal(await quote.getAttribute("href"), "/business/trades");
    const bounds = await quote.boundingBox();
    assert.ok(bounds && bounds.y + bounds.height <= 830, "the quote starter is available without scrolling");
    await page.goto(base + "/business");
    assert.ok(await entry.isVisible());
    await page.getByText("Use your AI assistant", { exact: true }).click();
    await fits();
    await entry.click();
    await page.locator("#say-text").waitFor();
    await fits();
    const input = await page.locator("#say-text").boundingBox();
    assert.ok(input && input.y >= 0 && input.y + input.height <= 830);

    await page.goto(base + "/try?example=fence&picks=plus1");
    await fits();
    assert.ok(await page.getByRole("heading", { name: "Try the client view." }).isVisible());
    const preview = page.getByText("Read it over first", { exact: true });
    await preview.click();
    await fits();
    await preview.click();
    const before = mailer.sent.length;
    await page.getByLabel("Your email").fill(email);
    await page.getByRole("button", { name: "Email me the agreement" }).click();
    await page.waitForURL(/\/try\?sent=/);
    await fits();
    assert.deepEqual(mailer.sent.slice(before).map((message) => message.to), [email]);
    await page.getByRole("link", { name: "Open your agreement" }).click();
    await page.locator(".paper").waitFor();
    assert.ok(await page.getByRole("heading", { name: "Backyard fence replacement" }).isVisible());
    await fits();
    await page.close();
  }
});
