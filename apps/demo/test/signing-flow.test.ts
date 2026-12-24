// Signing-page checks: a refresh after a wrong code must not spend another try,
// and a typed name that is not the signer's name must be warned about first.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { fileSealKey, mailCodeSender, memoryMailer, SigningService, SqliteStore, type DocInput } from "@yesdoc/core";

import { createApp } from "../src/app.ts";
import { memoryDocIndex } from "../src/docs.ts";

const home = mkdtempSync(join(tmpdir(), "yesdoc-signing-flow-"));
test.after(() => rmSync(home, { recursive: true, force: true }));
const sealKey = fileSealKey({ dir: join(home, "key") });
const mark = JSON.stringify([[[10, 10], [200, 120], [400, 40]]]);

const job = (): DocInput => ({
  yesdoc: 1,
  title: "Fence quote",
  from: { name: "Studio", email: "studio@example.test" },
  to: { name: "ben boyle" },
  date: "2026-12-01",
  currency: "CAD",
  signers: [{ id: "ben", name: "ben boyle", email: "ben@example.test" }],
  parts: [{ kind: "text", id: "work", text: "Replace the back fence." }],
});

async function start(t: { after(fn: () => unknown): void }) {
  const store = new SqliteStore(":memory:");
  const mailer = memoryMailer();
  const now = () => new Date("2026-12-01T18:00:00Z");
  const service = new SigningService({
    store,
    sealKey,
    sender: mailCodeSender(mailer, { from: "YesDoc <sign@example.com>" }),
    now,
  });
  const server: Server = createServer((req, res) => void app(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const app = createApp({
    service,
    store,
    docs: memoryDocIndex(),
    publicUrl: base,
    businessKey: "local-only-signing-flow",
    demo: false,
    links: { mailer, from: "YesDoc <sign@example.com>" },
    now,
    log: () => {},
  });
  const get = (path: string) => fetch(base + path, { redirect: "manual" });
  const post = (path: string, fields: Record<string, string>) =>
    fetch(base + path, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields),
    });
  const lastCode = () => /^\s{4}(\d{6})$/m.exec(mailer.sent.findLast((mail) => mail.subject.includes("code"))!.text)![1]!;
  return { base, get, post, service, lastCode };
}

async function readyToSign(service: SigningService, post: (path: string, fields: Record<string, string>) => Promise<Response>) {
  const { docId } = await service.create(job());
  await service.freeze(docId, 1);
  const sent = await post(`/d/${docId}/code`, { n: "1" });
  const challenge = /\?c=([\w-]+)#sign$/.exec(sent.headers.get("location")!)![1]!;
  return { docId, challenge };
}

test("refreshing after a wrong verification code does not spend another try", async (t) => {
  let chromium;
  try {
    const pw = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = pw.default ?? pw);
  } catch { return t.skip("no browser here"); }
  const { base, post, service, lastCode } = await start(t);
  const { docId, challenge } = await readyToSign(service, post);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const wrong = lastCode() === "000000" ? "000001" : "000000";
  const tries = async () => (await service.audit(docId)).lines.filter((line) => line.kind === "code.wrong").length;
  const attempt = async () => {
    await page.locator("#sign-form [name=code]").fill(wrong);
    await page.getByLabel("Your full name").fill("ben boyle");
    await page.locator("#sign-form [name=agree]").check();
    if (!(await page.locator("#sign-form [name=mark]").inputValue())) {
      const pad = page.locator("canvas[data-pad]");
      await pad.scrollIntoViewIfNeeded();
      const box = (await pad.boundingBox())!;
      await page.mouse.move(box.x + 15, box.y + 40);
      await page.mouse.down();
      await page.mouse.move(box.x + 60, box.y + 15, { steps: 5 });
      await page.mouse.move(box.x + 90, box.y + 35, { steps: 5 });
      await page.mouse.up();
    }
    await page.getByRole("button", { name: "Sign", exact: true }).click();
  };
  await page.goto(`${base}/d/${docId}?c=${challenge}#sign`);
  await attempt();
  await page.getByText("4 tries left").waitFor();
  // What they typed and drew is still there, and the address is the agreement's own.
  assert.equal(await page.getByLabel("Your full name").inputValue(), "ben boyle");
  assert.notEqual(await page.locator("#sign-form [name=mark]").inputValue(), "");
  await page.waitForURL(`${base}/d/${docId}?c=${challenge}#sign`);
  await page.locator("#sign .notice.error:focus").waitFor();
  assert.equal(await tries(), 1);

  for (let i = 0; i < 2; i += 1) {
    const again = page.waitForRequest((request: { isNavigationRequest(): boolean }) => request.isNavigationRequest());
    await page.reload();
    assert.equal((await again).method(), "GET");
    await page.locator("#sign-form").waitFor();
    assert.equal(await tries(), 1);
  }
  await attempt();
  await page.getByText("3 tries left").waitFor();
  assert.equal(await tries(), 2);
});

test("signing with a name that is not the signer's asks for a clear warning first", async (t) => {
  const { get, post, service, lastCode } = await start(t);
  const { docId, challenge } = await readyToSign(service, post);
  const page = await (await get(`/d/${docId}?c=${challenge}`)).text();
  assert.match(page, /data-expected-name="ben boyle"/);

  const signing = { challenge, name: "b", mark, agree: "1", code: lastCode() };
  const warned = await post(`/d/${docId}/sign`, signing);
  assert.equal(warned.status, 400);
  const warning = await warned.text();
  assert.match(warning, /You typed “b”, but this agreement was sent to ben boyle/);
  assert.match(warning, /name="confirm_name"/);
  assert.match(warning, /value="b"/);
  assert.equal((await service.state(docId)).status, "frozen");
  assert.equal((await service.audit(docId)).lines.filter((line) => line.kind === "code.wrong").length, 0);

  const signed = await post(`/d/${docId}/sign`, { ...signing, confirm_name: "1" });
  assert.equal(signed.headers.get("location"), `/d/${docId}?signed=1`);
  const finished = await (await get(`/d/${docId}?signed=1`)).text();
  assert.match(finished, /<p class="sig">b<\/p>/);
  assert.match(finished, /Sent to ben boyle/);
});
