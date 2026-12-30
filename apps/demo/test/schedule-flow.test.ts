import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileSealKey, memoryMailer, mailCodeSender, SigningService, SqliteStore } from "@yesdoc/core";
import { verifyPdf } from "@yesdoc/verify";
import type { Doc } from "@yesdoc/schema";
import { AGREEMENT_HTML } from "../src/agreement-view.ts";
import { createApp } from "../src/app.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { memoryAccounts } from "../src/accounts.ts";
import { memoryOAuth } from "../src/oauth.ts";

async function setup(t: TestContext, parts?: Doc["parts"]) {
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-delivery-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const now = () => new Date("2027-05-14T16:02:00Z");
  const store = new SqliteStore(":memory:");
  const accounts = memoryAccounts(), oauth = memoryOAuth(), docs = memoryDocIndex(), mailer = memoryMailer();
  const from = "YesDoc <sign@example.org>";
  const service = new SigningService({ store, sealKey: fileSealKey({ dir }), sender: mailCodeSender(mailer, { from }), now });
  const server = createServer((req, res) => void app(req, res));
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const key = () => randomBytes(16).toString("base64url");
  const app = createApp({ publicUrl: base, demo: false, businessKey: key(), service, store, accounts, docs, oauth, now, links: { mailer, from }, log: () => {} });
  const business = await accounts.ensure({ id: key(), email: "dispatch@example.org", createdAt: now().toISOString() });
  const token = key();
  await oauth.putToken({ account: business.id, hash: createHash("sha256").update(token).digest("hex"), kind: "access",
    clientId: "chat", grant: "private", createdAt: now().toISOString(), expiresAt: new Date(now().getTime()+3600000).toISOString() });
  const client = { name: "Jamie Ellis", email: "jamie@example.org", id: "client" };
  const { docId: documentId, rev } = await service.create({
    yesdoc: 1, title: parts ? "Window care" : "Six windows", date: "2027-05-03", from: { name: "Parkview Glass" }, currency: "CAD",
    signers: [client], to: { name: client.name }, parts: parts ?? [{ kind: "text", id: "scope", text: "Delivery time to be arranged." }],
  });
  await docs.add(documentId, now().toISOString(), business.id);
  const { n } = await service.freeze(documentId, rev);
  const { challengeId } = await service.requestCode(documentId, n);
  const code = () => /^\s{4}(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
  await service.sign(documentId, { challengeId, code: code(), typedName: client.name, agree: true, mark: [[[10, 20],[80, 90],[160, 15]]] });
  const call = async (name: string, args = {}) => {
    const res = await fetch(base + "/mcp", { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { documentId, ...args } } }) });
    assert.equal(res.status, 200);
    return (await res.json() as any).result;
  };
  const read = async () => (await call("get_document")).structuredContent.scheduling;
  const link = base + "/d/" + documentId;
  const common = { id: "rule_private", reference: "supplier-4821" };
  const enable = (args = {}) => call("enable_schedule", { ...common, n, signerId: client.id, kind: "delivery", confirmed: true, ...args });
  const slot = { ...common, start: "2027-05-18T14:00:00Z", end: "2027-05-18T18:00:00Z", timeZone: "America/Edmonton", eventId: "event_private" };
  const offer = (args = {}) => call("offer_schedule", { ...slot, ...args });
  const post = async (fields: Record<string, string>) => fetch(link + "/schedule", { method: "POST", redirect: "manual",
    headers: { origin: base }, body: new URLSearchParams(fields) });
  return { base, business, client, service, documentId, link, mailer, enable, offer, call, read, post, code, n };
}

test("a matched update asks only the named signer once, on the original agreement", async t => {
  const { link, client, mailer, enable, offer, read } = await setup(t);
  const before = mailer.sent.length;
  const enabled = await enable();
  assert.ok(!enabled.isError, enabled.content[0].text);
  assert.equal((await read())[0].status, "watching");
  assert.equal((await offer({ reference: "other" })).isError, true);
  assert.equal(mailer.sent.length, before);
  const result = await offer();
  assert.ok(!result.isError, result.content[0].text);
  assert.equal((await read())[0].status, "pending");
  await offer();
  assert.equal(mailer.sent.length, before+1);
  const note = mailer.sent.at(-1)!;
  assert.equal(note.to, client.email);
  assert.ok(note.text.includes(link+"#schedule"));
  assert.match(note.text, /May 18/);
  const body = await (await fetch(link)).text();
  assert.match(body, /Confirm this time/);
  assert.match(body, /Ask for another time/);
  assert.match(body, /8:00.*12:00/);
  for (const url of ["", "/doc.json", "/record.json"]) {
    assert.doesNotMatch(await (await fetch(link+url)).text(), /rule_private|supplier-4821|event_private/);
  }
});

test("only a verified response to this exact window and choice tells the contractor to arrange delivery", async t => {
  const { service, documentId, link, mailer, business, client, call, enable, offer, read, post, code } = await setup(t);
  const original = await service.sealedPdf(documentId);
  await enable();
  await offer();
  const slot = /name="slot" value="(\w+)"/.exec(await (await fetch(link)).text())![1]!;
  const fields = { slot, answer: "confirmed" };
  const verify = await post(fields);
  assert.equal(verify.status, 200);
  const challenge = /name="challenge" value="([\w-]+)"/.exec(await verify.text())![1]!;
  const approval = { ...fields, challenge, code: code() };
  assert.equal(mailer.sent.at(-1)!.to, client.email);
  assert.match(mailer.sent.at(-1)!.subject, /time/i);
  assert.equal((await post({ ...approval, answer: "reschedule" })).status, 400);
  assert.equal((await read())[0].status, "pending");
  const sent = mailer.sent.length;
  assert.equal((await post(approval)).status, 303);
  assert.equal((await read())[0].status, "confirmed");
  assert.match(await (await fetch(link)).text(), /Time confirmed/);
  assert.equal(mailer.sent.at(-1)!.to, business.email);
  assert.match(mailer.sent.at(-1)!.text, /Jamie Ellis/);
  assert.equal((await post(approval)).status, 409);
  assert.equal(mailer.sent.length, sent + 1);
  assert.deepEqual(await service.sealedPdf(documentId), original);
  assert.equal((await call("get_document")).structuredContent.signed.version, 1);
});

test("a mobile signer can request another time and a withdrawn offer cannot be approved from an old tab", async t => {
  const mod = process.env.PLAYWRIGHT_MODULE ?? "playwright";
  const engine = await import(mod).catch(() => null);
  if (!engine) return t.skip("Chromium unavailable");
  const browser = await engine.chromium.launch({ executablePath: process.env.CHROME });
  t.after(() => browser.close());
  const { link, base, code, post, enable, offer, read, call, mailer } = await setup(t);
  const page = await browser.newPage({ viewport: { width: 360, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  await page.route("**/*", (r: any) => r.request().url().startsWith(base + "/") ? r.continue() : r.abort());
  await enable();
  await offer();
  await page.goto(link + "#schedule");
  const panel = page.locator("#schedule");
  assert.ok(await panel.isVisible());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await panel.getByRole("button", { name: "Ask for another time" }).click();
  const first = await page.locator('[name="challenge"]').inputValue();
  await page.getByRole("button", { name: "Send a new code" }).click();
  assert.notEqual(await page.locator('[name="challenge"]').inputValue(), first);
  assert.equal((await read())[0].status, "pending");
  await page.getByLabel("Verification code").fill(code());
  await page.getByRole("button", { name: "Ask for another time" }).click();
  await panel.getByText("Another time requested").waitFor();
  assert.equal((await read())[0].status, "reschedule");
  const id = "second_rule";
  await enable({ id });
  await offer({ id, eventId: "new_event", start: "2027-05-19T14:00:00Z", end: "2027-05-19T18:00:00Z" });
  await page.reload();
  const slot = await panel.locator('[name="slot"]').inputValue();
  await panel.getByRole("button", { name: "Confirm this time" }).click();
  const challenge = await page.locator('[name="challenge"]').inputValue();
  const old = { slot, challenge, code: code(), answer: "confirmed" };
  const cancelled = await call("cancel_schedule", { id, confirmed: true });
  assert.ok(!cancelled.isError, cancelled.content[0].text);
  const count = mailer.sent.length;
  assert.equal((await post(old)).status, 409);
  assert.equal(mailer.sent.length, count);
  assert.equal((await read())[1].status, "cancelled");
});

test("a mobile signer gives notice, the owner is notified and the original PDF remains sealed", async t => {
  const mod = process.env.PLAYWRIGHT_MODULE ?? "playwright";
  const engine = await import(mod).catch(() => null);
  if (!engine) return t.skip("Chromium unavailable");
  const browser = await engine.chromium.launch({ executablePath: process.env.CHROME });
  t.after(() => browser.close());
  const { base, call, link, mailer, code, n, business } = await setup(t, [
    { kind: "lines", id: "pricing", items: [{ id: "base", text: "Monthly work", qty: 6, unit: "month", unitCents: 85000 }] },
    { kind: "term", id: "duration", months: 6, renews: true, noticeDays: 30 },
  ]);
  const pdf = async () => Buffer.from(await (await fetch(`${link}/signed/${n}.pdf`)).arrayBuffer());
  const original = await pdf();
  assert.equal((await verifyPdf(original)).status, "intact");
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.route("**/*", (r: any) => r.request().url().startsWith(base + "/") ? r.continue() : r.abort());
  await page.goto(link);
  await page.getByRole("link", { name: "Give notice" }).click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const action = page.locator("form:has(button)").first();
  const address = await action.getAttribute("action");
  const head = await page.locator("[name=head]").inputValue();
  const foreign = await fetch(base + address, { method: "POST", headers: { origin: "null", "sec-fetch-site": "same-site" }, body: new URLSearchParams({ head }) });
  assert.equal(foreign.status, 403);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await page.locator("[name=code]").waitFor();
  const issued = await page.locator("[name=challenge]").inputValue();
  await page.getByLabel("Verification code").fill(code());
  await page.getByRole("button", { name: "Send a new code" }).click();
  assert.notEqual(await page.locator("[name=challenge]").inputValue(), issued);
  assert.equal((await call("get_document")).structuredContent.term.status, "Renews");
  await page.locator("[name=code]").fill(code());
  await page.getByRole("button", { name: "Confirm notice", exact: true }).click();
  await page.locator(".term-current").waitFor();
  assert.match(await page.locator(".term-current").innerText(), /Ends Nov 13, 2027/);
  assert.equal(mailer.sent.at(-1)?.to, business.email);
  assert.equal((await call("get_document")).structuredContent.term.status, "Ends");
  assert.ok(original.equals(await pdf()));
});

test("the compact signed card names the next instalment and shows only its unpaid amount", async t => {
  const { call, service, documentId } = await setup(t, [
    { kind: "lines", id: "pricing", items: [{ id: "base", text: "Window care", qty: 1, unitCents: 40000 }] },
    { kind: "schedule", id: "instalments", steps: [
      { id: "deposit", text: "Deposit", cents: 10000, due: { date: "2027-05-14" } },
      { id: "balance", text: "Balance", rest: true, due: { date: "2027-05-31" } },
    ] },
  ]);
  const receipt = async () => (await call("get_document")).structuredContent.view.receipt;
  await service.payStep(documentId, "deposit", { amountCents: 8000, method: "cash" });
  assert.deepEqual((await receipt()).payment, { label: "Deposit", amount: "$20.00", date: "2027-05-14", status: "today" });
  await service.payStep(documentId, "deposit", { amountCents: 2000, method: "cash" });
  assert.deepEqual((await receipt()).payment, { label: "Balance", amount: "$300.00", date: "2027-05-31", status: "upcoming" });
  await service.payStep(documentId, "balance", { method: "cash" });
  assert.equal((await receipt()).payment, undefined);
});

test("a signed retainer keeps its card, payment progress and scroll position on host replays", async t => {
  const engine = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright").catch(() => null);
  if (!engine) return t.skip("Chromium unavailable");
  const { call, link, service, documentId, base } = await setup(t, [
    { kind: "notice", id: "intro", text: "Sample only. No payment is owed." },
    { kind: "lines", id: "pricing", items: [
      { id: "base", text: "Social media management", qty: 6, unit: "month", unitCents: 85000 },
      { id: "extra", text: "Photo shoot", qty: 1, kind: "optional", unitCents: 30000 },
    ] },
    { kind: "term", id: "duration", months: 6, renews: true, noticeDays: 30 },
    { kind: "schedule", id: "months", steps: [5,6,7,8,9,10].map((month, i) => ({
      text: "Month " + (i+1), id: "m" + (i+1), cents: 85000, due: { date: `2027-${String(month).padStart(2, "0")}-14` },
    })) },
  ]);
  await service.payStep(documentId, "m1", { method: "e-transfer", paidOn: "2027-05-14" });
  const sender = (await call("get_document")).structuredContent;
  const response = await fetch(base + "/mcp/reader", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_agreement", arguments: { link } } }) });
  const reader = (await response.json() as any).result.structuredContent;
  assert.ok(sender.view.sender && reader.view.review);
  assert.equal(sender.view.receipt.payment.label, "Month 2");
  assert.deepEqual(reader.view.receipt.payment, sender.view.receipt.payment);
  assert.equal(sender.view.receipt.term.actions[0].url, sender.term.actions[0].reviewUrl);
  assert.equal(reader.view.receipt.term.actions[0].url, reader.agreement.term.actions[0].reviewUrl);
  assert.notEqual(reader.view.receipt.term.actions[0].url, sender.view.receipt.term.actions[0].url);
  const browser = await engine.chromium.launch({ executablePath: process.env.CHROME });
  t.after(() => browser.close());
  for (const [data, width, colorScheme] of [[sender, 680, "dark"], [reader, 320, "light"]] as const) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, colorScheme });
    page.setDefaultTimeout(6000);
    await page.route("**/*", (r: any) => r.abort());
    await page.setContent(AGREEMENT_HTML);
    const deliver = (result = data) => page.evaluate((structuredContent: any) => window.postMessage({
      jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { structuredContent },
    }, "*"), result);
    await deliver();
    await page.getByText("Signed", { exact: true }).waitFor();
    assert.equal(await page.locator(".letter-art").count(), 1);
    assert.equal(await page.locator(".receipt input").count(), 0);
    assert.ok(await page.getByText("Sample only. No payment is owed.").isVisible());
    assert.match(await page.locator(".standing").innerText(), /\$850\.00.*\$5,100\.00/s);
    const next = page.locator(".standing .instalment");
    assert.match(await next.innerText(), /Month 2.*Jun 14, 2027.*\$850\.00/s);
    assert.equal(await next.locator("time").getAttribute("datetime"), "2027-06-14");
    assert.equal(await page.locator("progress").evaluate((p: HTMLProgressElement) => p.value), 1/6);
    assert.equal(await page.locator("body").evaluate((n: HTMLElement) => n.scrollWidth <= innerWidth), true);
    await page.getByText("Agreement details").click();
    const terms = page.locator(".terms");
    assert.ok(await terms.getByText("Excluded").isVisible());
    // The chat scrolls, never the card; beside the chat the page itself does.
    assert.ok(await terms.evaluate((n: HTMLElement) => n.scrollHeight <= n.clientHeight + 1));
    await page.setViewportSize({ width, height: 400 });
    const scrolled = () => page.evaluate(() => document.documentElement.scrollTop);
    await page.evaluate(() => { document.documentElement.scrollTop = 120; });
    const y = await scrolled();
    assert.equal(y, 120);
    await deliver();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.ok(await terms.isVisible());
    assert.equal(await scrolled(), y);
    const refreshed = structuredClone(data);
    refreshed.view.receipt.paid = "$1,700.00";
    refreshed.view.receipt.progress = 2/6;
    await deliver(refreshed);
    await page.getByText("$1,700.00", { exact: true }).waitFor();
    assert.ok(await terms.isVisible());
    assert.equal(await scrolled(), y);
    await page.close();
  }
});
