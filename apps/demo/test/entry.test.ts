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
import { memoryOAuth } from "../src/oauth.ts";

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
  const prompts: string[] = [];
  const app = createApp({
    service, store, docs: memoryDocIndex(), businessKey: "local-entry-key", publicUrl: base,
    connectorKey: "a-local-connector-key-of-24-chars", accounts: memoryAccounts(), demo: false,
    links: { mailer, from }, openSend: { sends: memoryWaitingSends() },
    oauth: memoryOAuth(),
    assistant: createAssistant({ apiKey: "local", fetch: async (_url, request) => {
      const body = String(request?.body);
      prompts.push(body);
      if (body.includes("Offline test")) return new Response("", { status: 429 });
      if (JSON.parse(body).messages.at(-1).role === "user") {
        const moves = [
          { op: "set_doc", fields: { title: "Fence replacement", currency: "CAD" } },
          { op: "add_part", part: { kind: "lines", id: "price", items: [{ id: "fence", text: "80 feet of fence", qty: 1, unitCents: 480000 }] } },
        ];
        const action = { id: "one", type: "function", function: { name: "edit_draft", arguments: JSON.stringify({ moves }) } };
        return Response.json({ choices: [{ message: { tool_calls: [action] } }] });
      }
      return Response.json({ choices: [{ message: { content: "Who should sign for the customer?" } }] });
    } }),
    log: () => {},
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const width of [320, 390, 900, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 830 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await context.route("**/*", (route: any) => route.request().url().startsWith(base + "/") ? route.continue() : route.abort());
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
    const code = /^\d{6}\b/.exec(mailer.sent.at(-1)!.subject)![0]!;
    for (const malformed of [code + "7", "x" + code]) {
      await box.fill(malformed);
      assert.ok(await box.inputValue() === malformed, "a bad paste must not auto-submit the first six digits");
    }
    const pasted = code.slice(0, 3) + "\u2009\u200b" + code.slice(3);
    if (width === 390) {
      // Returning from Mail can focus the tab before the first authenticated page loads.
      const polls = await box.evaluate((input: HTMLInputElement, value: string) => {
        let checks = 0;
        const fetch = window.fetch;
        window.fetch = (url, init) => {
          if (url === "/business/signin/check") checks++;
          return fetch(url, init);
        };
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        window.dispatchEvent(new Event("focus"));
        return checks;
      }, pasted);
      assert.equal(polls, 0, "a link check cannot interrupt the code sign-in");
    } else if (width === 900) {
      // A tab still waiting for the code should pick up a sign-in in the same browser.
      const link = mailer.sent.at(-1)!.text.split("\n").find(line => line.startsWith(base + "/business/signin/"));
      assert.ok(link);
      const other = await context.newPage();
      await other.goto(link);
      await other.getByRole("button", { name: "Sign in", exact: true }).click();
      await other.waitForURL(base + "/business/build");
      await other.close();
      await page.bringToFront();
    } else await box.fill(pasted);
    await page.waitForURL(base + "/business/build");
    await fits();
    const entry = page.getByRole("button", { name: /Draft with AI/ });
    assert.ok(await entry.isVisible());
    const setup = page.locator(".build-connect summary");
    assert.match(await setup.innerText(), /Claude.*ChatGPT/);
    const visible = await setup.boundingBox();
    assert.ok(visible && visible.y + visible.height <= 830, "connected chat is visible before scrolling");
    assert.ok(await page.getByRole("main").getByRole("link", { name: /Upload a PDF/ }).isVisible());
    const quote = page.getByRole("main").getByRole("link", { name: /Fill in a quote/ });
    assert.equal(await quote.getAttribute("href"), "/business/trades");
    const bounds = await quote.boundingBox();
    assert.ok(bounds && bounds.y + bounds.height <= 830, "the quote starter is available without scrolling");
    await quote.click();
    await page.waitForURL(base + "/business/trades");
    await fits();
    const price = await page.locator('input[name="i0_price"]').boundingBox();
    assert.ok(price && price.y + price.height < 830, "the first price is visible");
    await page.getByText("Client choices", { exact: true }).click();
    await fits();
    await page.goto(base + "/business");
    assert.ok(await entry.isVisible());
    await setup.click();
    assert.equal(await page.locator(".build-connect a.button").getAttribute("href"), "/connect");
    assert.match(await page.locator(".build-connect").innerText(), /Use YesDoc to draft/);
    await fits();
    await setup.click();
    const ask = "Replace 80 feet of fence for $4,800 CAD with 25% down.";
    const count = prompts.length;
    const emails = mailer.sent.length;
    await page.getByLabel("Describe the job", { exact: true }).fill(ask);
    assert.equal(prompts.length, count);
    await entry.click();
    await page.locator("#say-text").waitFor();
    assert.match(page.url(), /\/business\/build\/[\w-]{22}$/);
    assert.equal(prompts.length, count + 2);
    assert.ok(prompts[count]!.includes(ask));
    assert.equal(await page.locator("#title").textContent(), "Fence replacement");
    assert.match(await page.locator("#said").innerText(), /Who should sign for the customer/);
    assert.equal(mailer.sent.length, emails);
    await fits();
    const input = await page.locator("#say-text").boundingBox();
    assert.ok(input && input.y >= 0 && input.y + input.height <= 830);
    if (width === 390) {
      await page.goto(base + "/business/build");
      const retry = "Offline test. Keep my description of the work.";
      await page.getByLabel("Describe the job", { exact: true }).fill(retry);
      await entry.click();
      await page.locator(".msg-error").waitFor();
      assert.equal(await page.locator("#say-text").inputValue(), retry);
      assert.equal(mailer.sent.length, emails);
    }

    await page.goto(base + "/try?example=fence&picks=plus1");
    await fits();
    assert.ok(await page.getByRole("heading", { name: "Try the client view." }).isVisible());
    const preview = page.getByText("Read it over first", { exact: true });
    await preview.click();
    await fits();
    await preview.click();
    const before = mailer.sent.length;
    await page.getByLabel("Your email").fill(email);
    await page.getByRole("button", { name: "Email me the agreement" }).dblclick();
    await page.waitForURL(/\/try\?sent=/);
    await fits();
    assert.deepEqual(mailer.sent.slice(before).map((message) => message.to), [email]);
    await page.getByRole("link", { name: "Open your agreement" }).click();
    await page.locator(".paper").waitFor();
    assert.ok(await page.getByRole("heading", { name: "Backyard fence replacement" }).isVisible());
    await fits();
    await context.close();
  }
});
