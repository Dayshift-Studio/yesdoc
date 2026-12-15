import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { fileSealKey, mailCodeSender, memoryMailer, sha256, SigningService, SqliteStore } from "@yesdoc/core";
import { createApp } from "../src/app.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { trustPage } from "../src/legal.ts";
import { checkPage } from "../src/views.ts";

const site = { publicUrl: "https://example.test", demo: false, openSend: false, connector: false };
const seal = { certificate: "a".repeat(64), selfMade: true, timestamped: false, mailed: false, sealedBy: "this site" };

test("both verification pages publish the two current certificates only when configured", () => {
  const dual = { ...seal, finalCertificate: "b".repeat(64) };
  for (const page of [trustPage(site, {}, dual), checkPage(dual).text]) {
    assert.ok(page.includes(dual.certificate) && page.includes(dual.finalCertificate));
    assert.match(page, /agreements and change orders/);
    assert.match(page, /invoices and receipts/i);
    assert.match(page, /self-issued certificate/);
    assert.doesNotMatch(page, /Adobe trusts|identity verified/);
  }
  for (const page of [trustPage(site, {}, seal), checkPage(seal).text]) {
    assert.ok(page.includes(seal.certificate));
    assert.doesNotMatch(page, /data-final-certificate|final certificate|temporarily unavailable/i);
  }
});

test("the PDF checker recognises the current agreement and receipt certificates and distinguishes an older copy", async t => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch {
    return t.skip("no browser here");
  }
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-seal-check-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteStore(":memory:");
  const mailer = memoryMailer();
  const sender = mailCodeSender(mailer, { from: "YesDoc <test@example.test>" });
  const sealKey = fileSealKey({ dir: join(dir, "regular") });
  const finalKey = fileSealKey({ dir: join(dir, "agreements") });
  let offline = false;
  const service = new SigningService({
    store, sender, sealKey,
    finalSealKey: { identity: async () => {
      if (offline) throw new Error("unavailable");
      return finalKey.identity();
    } },
  });
  const sign = async (host: SigningService) => {
    const { docId } = await host.create({
      title: "Fence repair", date: "2026-12-10", currency: "CAD", taxBps: 0,
      from: { name: "Fencing Ltd." }, to: { name: "Jess" },
      items: [{ id: "labour", text: "Repair a gate", qty: 1, unitCents: 18000 }],
      signers: [{ id: "jess", name: "Jess", email: "jess@example.test" }],
    });
    await host.freeze(docId, 1);
    const { challengeId } = await host.requestCode(docId, 1);
    const code = /^\s{4}(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
    await host.sign(docId, { challengeId, code, typedName: "Jess", agree: true, mark: [[[10, 10], [200, 120], [400, 40]]] });
    return docId;
  };
  const older = new SigningService({ store, sender, sealKey: fileSealKey({ dir: join(dir, "retired") }) });
  const archive = await older.sealedPdf(await sign(older));
  const docId = await sign(service);
  const agreement = await service.sealedPdf(docId);
  const { i } = await service.invoice(docId, { amountCents: 18000 });
  const { p } = await service.recordPayment(docId, i);
  const receipt = await service.statementPdf(docId, "receipt", p);

  const server = createServer((req, res) => void app(req, res));
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const app = createApp({ service, store, publicUrl: base, docs: memoryDocIndex(), businessKey: "local-test-only", demo: false });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 800 } });
  page.setDefaultTimeout(5000);
  await page.route("**/*", (route: any) => route.request().url().startsWith(base + "/") && route.request().method() === "GET" ? route.continue() : route.abort());
  const check = async (name: string, bytes: Uint8Array) => {
    const lookup = page.waitForResponse(base + "/check/lookup?sha256=" + sha256(bytes));
    await page.locator("[data-file]").setInputFiles({ name, mimeType: "application/pdf", buffer: Buffer.from(bytes) });
    assert.deepEqual(Object.keys(await (await lookup).json()).sort(), ["found", "n", "sealedAt"]);
    const result = page.locator("#result");
    await result.getByText("YesDoc recorded this exact file.").waitFor();
    const words = await result.innerText();
    assert.match(words, /The seal is intact/);
    return words;
  };
  const fingerprints = [await service.finalSealCertificate(), await service.sealCertificate()];
  for (const [path, selector] of [["/trust", "#verification"], ["/check", "#check"]] as const) {
    await page.goto(base + path);
    await page.locator(selector + " summary").first().click();
    assert.deepEqual(await page.locator(selector + " code.hash").allTextContents(), fingerprints);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }
  assert.match(await check("agreement.pdf", agreement), /current certificate for completed agreements/);
  assert.match(await check("receipt.pdf", receipt), /current standard certificate/);
  assert.match(await check("archive.pdf", archive), /earlier certificate/);

  offline = true;
  for (const path of ["/trust", "/check"]) {
    const response = await page.goto(base + path);
    assert.equal(response.status(), 200);
    assert.match(await page.locator("main").textContent(), /fingerprint is temporarily unavailable/);
  }
  const words = await check("agreement.pdf", agreement);
  assert.match(words, /temporarily unavailable/);
  assert.doesNotMatch(words, /earlier certificate|different certificate/);
  assert.match(await check("receipt.pdf", receipt), /current standard certificate/);
});
