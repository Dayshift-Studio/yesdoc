import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { fileSealKey, mailCodeSender, memoryMailer, SigningService, SqliteStore, type DocInput } from "@yesdoc/core";

import { createApp } from "../src/app.ts";
import { memoryDocIndex } from "../src/docs.ts";

test("a signer can withdraw a change request, receive a decline on another, and sign the original agreement", async (t) => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch {
    return t.skip("no browser here");
  }
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-change-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteStore(":memory:");
  const mailer = memoryMailer();
  const from = "YesDoc <sign@example.com>";
  const businessKey = "local-only-change-test";
  let clock = Date.parse("2026-12-01T18:00:00Z");
  const now = () => new Date(clock);
  const service = new SigningService({ store, sealKey: fileSealKey({ dir }), sender: mailCodeSender(mailer, { from }), now });
  const server = createServer((req, res) => void app(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const app = createApp({ service, store, docs: memoryDocIndex(), publicUrl: base, businessKey, demo: false, links: { mailer, from }, now, log: () => {} });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const sender = await browser.newPage();
  const signerContext = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const signer = await signerContext.newPage();
  for (const page of [sender, signer]) {
    page.setDefaultTimeout(5000);
    await page.route("**/*", (route: any) => route.request().url().startsWith(base + "/") ? route.continue() : route.abort());
  }

  const client = { id: "s1", name: "Barb McLeod", email: "barb@example.com" };
  const doc: DocInput = {
    yesdoc: 1,
    title: "Fence installation",
    date: "2026-12-01",
    from: { name: "Meridian Fence Systems", email: "meridian@example.com" },
    to: { name: client.name },
    signers: [client],
    currency: "CAD",
    parts: [
      { kind: "lines", id: "work", items: [{ id: "fence", text: "80 feet of cedar fence", qty: 1, unitCents: 460000 }] },
      { kind: "text", id: "date", text: "Installation starts May 14, 2027. Removal is included." },
    ],
  };
  const post = (path: string, form: Record<string, string>) => sender.request.post(base + path, { form, maxRedirects: 0 });
  assert.equal((await post("/business/signin", { key: businessKey })).status(), 303);
  const sent = await post("/business/new", { json: JSON.stringify(doc), send: "1" });
  assert.equal(sent.status(), 303);
  const id = /\/business\/d\/([\w-]{22})/.exec(sent.headers().location)![1]!;
  const link = base + "/d/" + id;
  assert.ok(mailer.sent.some((message) => message.to === client.email && message.text.includes(link)));
  const latestCode = () => {
    const mail = mailer.sent.at(-1)!;
    assert.equal(mail.to, client.email);
    return /^\s{4}(\d{6})$/m.exec(mail.text)![1]!;
  };
  const panel = signer.getByRole("region", { name: "Change request" });
  const waiting = panel.getByText("Waiting for an update", { exact: true });
  const withdraw = panel.getByRole("button", { name: "Withdraw request" });
  const request = async (text: string, first: boolean) => {
    await panel.getByText("Request a change", { exact: true }).click();
    const [about] = await panel.getByLabel("What needs to change?").selectOption({ index: 1 });
    await panel.getByLabel("Describe all changes in one request").fill(text);
    const verify = signer.getByRole("button", { name: "Send verification code" });
    if (first) {
      await verify.click();
      const code = signer.getByLabel("Verification code", { exact: true });
      await code.waitFor();
      assert.equal((await service.state(id)).asks.length, 0);
      await code.fill(latestCode());
    } else assert.ok(await verify.isHidden());
    await signer.getByRole("button", { name: "Send request" }).click();
    await waiting.waitFor();
    assert.ok(await signer.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.ok(await withdraw.isVisible());
    assert.equal(await signer.getByRole("button", { name: /^(Continue to sign|Agree and sign|Send me a code|Sign)$/ }).count(), 0);
    const pending = (await service.state(id)).asks.filter((ask) => !ask.answered);
    assert.equal(pending.length, 1);
    assert.equal(pending[0]!.text, text);
    assert.equal(pending[0]!.about, about);
    assert.equal(pending[0]!.signerId, client.id);
  };

  await signer.goto(link);
  await request("Can we add a gate and move installation to May 21?", true);
  await signer.reload();
  await waiting.waitFor();
  await withdraw.click();
  await panel.getByText(/Request withdrawn/).waitFor();
  await signer.getByRole("button", { name: "Continue to sign" }).click();
  await signer.getByRole("link", { name: "View PDF" }).waitFor();
  const frozen = await service.state(id);
  assert.equal(frozen.status, "frozen");
  assert.equal(frozen.asks[0]?.answered?.how, "withdrawn");

  const second = "Could you include staining for the same price?";
  await request(second, false);
  await sender.goto(base + "/business/d/" + id);
  const pending = sender.locator(".asks-business .ask-waiting").filter({ hasText: second });
  assert.ok((await pending.innerText()).includes(client.name));
  await pending.getByText("Decline request", { exact: true }).click();
  const reason = "Staining needs a separate visit once the wood is dry.";
  await pending.getByLabel("Reason (optional)").fill(reason);
  await pending.getByRole("button", { name: "Confirm decline" }).click();
  assert.ok(mailer.sent.some((message) => message.to === client.email && message.text.includes(reason)));

  await signer.goto(link);
  assert.ok(await waiting.isHidden());
  assert.ok(await withdraw.isHidden());
  await panel.getByText(reason).waitFor();
  await signer.getByRole("button", { name: "Send me a code" }).click();
  const sign = signer.locator("#sign-form");
  await sign.getByLabel("Code", { exact: true }).fill(latestCode());
  await sign.getByLabel("Your full name").fill(client.name);
  await sign.locator('input[name="agree"]').check();
  const pad = sign.locator("canvas[data-pad]");
  await pad.scrollIntoViewIfNeeded();
  const box = await pad.boundingBox();
  await signer.mouse.move(box.x + 20, box.y + 30);
  await signer.mouse.down();
  await signer.mouse.move(box.x + 120, box.y + 50, { steps: 6 });
  await signer.mouse.up();
  const ink = await sign.locator('[name="mark"]').inputValue();
  assert.ok(ink);
  const previous = await sign.locator('[name="challenge"]').inputValue();
  const resend = sign.getByRole("button", { name: "Send again" });
  const before = mailer.sent.length;
  clock += 11 * 60_000;
  await sign.getByRole("button", { name: "Sign", exact: true }).click();
  await signer.getByText(/That code has expired/).waitFor();
  assert.equal(await sign.locator('[name="agree"]').isChecked(), false);
  assert.equal(await sign.getByLabel("Code", { exact: true }).isEditable(), false);
  assert.equal(mailer.sent.length, before);
  await signer.route(link + "/code", (route: any) => route.abort());
  await resend.click();
  await sign.getByText(/Couldn’t confirm/).waitFor();
  assert.equal(await sign.locator('[name="challenge"]').inputValue(), previous);
  assert.equal(await sign.locator('[name="mark"]').inputValue(), ink);
  await signer.unroute(link + "/code");
  const requested = signer.waitForRequest(link + "/code");
  await resend.click();
  await sign.getByText("New code sent. Enter the latest code.").waitFor();
  assert.equal(await signer.getByText(/That code has expired/).count(), 0);
  assert.equal(await sign.locator('[name="agree"]').isChecked(), false);
  await sign.locator('[name="agree"]').check();
  assert.deepEqual([...new URLSearchParams((await requested).postData()).keys()].sort(), ["n", "signer"]);
  assert.equal(mailer.sent.length, before + 1);
  assert.equal(await sign.getByLabel("Your full name").inputValue(), client.name);
  assert.equal(await sign.locator('[name="mark"]').inputValue(), ink);
  const challenge = await sign.locator('[name="challenge"]').inputValue();
  assert.notEqual(challenge, previous);
  // A second tab cannot reuse these entries once this version is signed.
  const previousTab = await signerContext.newPage();
  previousTab.setDefaultTimeout(5000);
  await previousTab.route("**/*", (route: any) => route.request().url().startsWith(base + "/") ? route.continue() : route.abort());
  await previousTab.goto(signer.url());
  await previousTab.locator('#sign-form input[name="agree"]').check();
  assert.equal(new URL(signer.url()).searchParams.get("c"), challenge);
  assert.equal(await sign.getByLabel("Code", { exact: true }).inputValue(), "");
  assert.ok(await sign.getByRole("button", { name: "Sign", exact: true }).isDisabled());
  assert.equal((await service.state(id)).status, "frozen");
  await sign.getByLabel("Code", { exact: true }).fill(latestCode());
  await sign.getByRole("button", { name: "Sign", exact: true }).click();
  await signer.getByRole("link", { name: "Download signed PDF", exact: true }).waitFor();
  const { state, doc: signed } = await service.doc(id);
  assert.equal(state.status, "signed");
  assert.equal(state.rev, 1);
  assert.deepEqual(state.asks.map((ask) => ask.answered?.how), ["withdrawn", "declined"]);
  assert.deepEqual(signed.parts, doc.parts);
  const afterSigning = mailer.sent.length;
  await previousTab.getByRole("button", { name: "Send again" }).click();
  await previousTab.getByRole("link", { name: "Review the current agreement" }).waitFor();
  assert.equal(await previousTab.locator('#sign-form input[name="agree"]').isChecked(), false);
  assert.ok(await previousTab.locator("#sign-form [data-sign]").isDisabled());
  assert.equal(mailer.sent.length, afterSigning);
});
