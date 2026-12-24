// Incoming mail is simulated with a private fixture. No inbox, model or real
// delivery is needed to exercise the connector, browser, seal and mail copy.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { PDFDocument } from "pdf-lib";
import { fileSealKey, mailCodeSender, memoryMailer, readForm, sha256, SigningService, SqliteStore } from "@yesdoc/core";
import { memoryAccounts } from "../src/accounts.ts";
import { createApp } from "../src/app.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { memoryOAuth } from "../src/oauth.ts";
import { PREVIEW_HTML } from "../src/preview-view.ts";

const address = "sam@example.org";
const originFile = "https://files.example.org/attachment.pdf";
const attachment = { file: { file_id: "attached-file", download_url: originFile }, selfSign: true };
const key = () => randomBytes(16).toString("base64url");

async function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-self-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = await PDFDocument.create();
  const sheet = source.addPage([612, 792]);
  const add = (line: string, y: number) => sheet.drawText(line, { x: 55, y, size: 13 });
  add("Site access acknowledgment", 701);
  add("Orientation completed at the shop.", 600);
  add("Return to visitor@example.org", 520);
  add("Office signature: ________________________________", 420);
  add("Visitor signature: _______________________________", 316);
  const bytes = Buffer.from(await source.save());
  const store = new SqliteStore(":memory:");
  const oauth = memoryOAuth(), accounts = memoryAccounts(), mailer = memoryMailer(), docs = memoryDocIndex();
  let clock = Date.parse("2026-12-14T16:00:00Z");
  const now = () => new Date(clock);
  const from = "YesDoc <sign@example.org>";
  let modelCalls = 0;
  const service = new SigningService({ store, sealKey: fileSealKey({ dir }), sender: mailCodeSender(mailer, { from }), now,
    decide: async () => { modelCalls++; throw new Error("An incoming PDF should not go to a model for placement"); } });
  const server = createServer((req, res) => void app(req, res));
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const app = createApp({
    publicUrl: base, businessKey: key(), service, store, docs, accounts, oauth, now, demo: false, links: { from, mailer },
    reader: async () => { throw new Error("No site requests"); },
    fetch: async (url) => {
      assert.equal(String(url), originFile);
      return new Response(new Uint8Array(bytes), { headers: { "content-type": "application/pdf" } });
    }, log: () => {},
  });
  const createdAt = new Date(clock - 60000).toISOString();
  const account = await accounts.ensure({ id: key(), email: address, createdAt });
  await accounts.ensure({ id: key(), email: "lee@example.org", createdAt });
  const token = key();
  await oauth.putToken({ account: account.id, kind: "access", hash: createHash("sha256").update(token).digest("hex"),
    clientId: "chat", grant: "private", createdAt: now().toISOString(), expiresAt: new Date(clock + 3600000).toISOString() });
  const call = async (name: string, args: unknown) => {
    const res = await fetch(base + "/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
    assert.equal(res.status, 200);
    return ((await res.json()) as any).result;
  };
  const signIn = async (email: string) => {
    const auth = (body: Record<string, string>) => fetch(base + "/business/signin", { method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: base }, body: new URLSearchParams(body) });
    await auth({ email });
    const code = /^([0-9]{6})/.exec(mailer.sent.at(-1)!.subject)![1]!;
    const res = await auth({ email, code });
    assert.equal(res.status, 303);
    return res.headers.getSetCookie()[0]!.split(";")[0]!;
  };
  const request = (cookie: string, path: string, body?: unknown) => fetch(base + path, {
    redirect: "manual", headers: { cookie, origin: base, "content-type": "application/json" },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  });
  const start = async () => {
    const result = await call("upload_form", attachment);
    assert.ok(!result.isError, result.content?.[0]?.text);
    const transfer = new URL(result.structuredContent.selfSignUrl);
    assert.equal(transfer.origin, base);
    assert.equal(transfer.pathname, "/business/upload");
    const ticket = transfer.searchParams.get("self")!;
    assert.ok(ticket);
    assert.doesNotMatch(JSON.stringify(result), /visitor@example|Office signature|\/form\/|attachment\.pdf|propose_document|sam@example/);
    assert.ok(!JSON.stringify(result).includes(sha256(bytes)));
    assert.equal(result.structuredContent.preview.selfSignUrl, transfer.href);
    return { result, transfer, path: "/business/upload/self?token=" + encodeURIComponent(ticket) };
  };
  return { base, call, start, request, signIn, bytes, service, mailer, modelCalls: () => modelCalls, advance: (minutes = 31) => { clock += minutes * 60000; } };
}

test("private PDF handoff is bound to a fresh attachment, the verified owner and a time limit", async t => {
  const { start, call, signIn, request, bytes, advance, mailer } = await fixture(t);
  const { path } = await start();
  assert.equal(mailer.sent.length, 0);
  for (const args of [{ pdf: sha256(bytes), selfSign: true }, { ...attachment, pdf: sha256(bytes) },
    { ...attachment, selfSign: "true" }, { ...attachment, cc: ["visitor@example.org"] }]) {
    assert.equal((await call("upload_form", args)).isError, true);
  }
  const own = await signIn(address);
  const other = await signIn("lee@example.org");
  const before = mailer.sent.length;
  assert.equal((await request(other, path)).status, 403);
  assert.equal((await request(own, path + "extra")).status, 403);
  const opened = await request(own, path);
  assert.equal(opened.status, 200);
  assert.match(opened.headers.get("cache-control") ?? "", /no-store/);
  const file = await opened.json() as any;
  assert.equal(file.email, address);
  assert.equal(file.pdf, sha256(bytes));
  assert.equal(file.pages[0].text, undefined);
  const route = "/business/upload/self";
  const fields = { title: "Site access", formName: "Site access", name: "Sam Bell", pdf: file.pdf, proof: file.proof,
    places: [{ signer: "s1", page: 1, kind: "signature", x: 200, y: 317, w: 176, h: 33 }], fills: [] };
  for (const change of [{ cc: [{ email: "visitor@example.org" }] }, { fromEmail: "visitor@example.org" },
    { signers: [{ id: "s1", email: "visitor@example.org" }] }, { places: [{ ...fields.places[0], signer: "s2" }] },
    { proof: "" }, { pdf: "0".repeat(64) }, { name: "" }, { places: [] }]) {
    const failure = await request(own, route, { ...fields, ...change });
    assert.ok([400,403,422].includes(failure.status), Object.keys(change).join(",") + " returned " + failure.status);
  }
  assert.equal((await request(other, route, fields)).status, 403);
  advance();
  assert.equal((await request(own, path)).status, 403);
  assert.equal(mailer.sent.length, before);
});

test("a local PDF can travel from an agent to a private review without a public file URL", async t => {
  const { base, call, request, bytes, signIn, mailer, modelCalls } = await fixture(t);
  const result = await call("upload_form", { selfSign: true, localSha256: sha256(bytes) });
  assert.ok(!result.isError, result.content?.[0]?.text);
  const { uploadUrl, token } = result.structuredContent;
  assert.equal(uploadUrl, base + "/business/upload/local");
  assert.match(token, /^[\w-]{43}$/);
  assert.match(result.content[0].text, new RegExp(`uploadUrl ${uploadUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.match(result.content[0].text, new RegExp(`Authorization: Bearer ${token}`));
  assert.ok(!JSON.stringify(result).includes(sha256(bytes)));
  assert.equal(mailer.sent.length, 0);
  const transfer = () => fetch(uploadUrl, {
    method: "POST", redirect: "error", body: bytes,
    headers: { authorization: "Bearer " + token, "content-type": "application/pdf" },
  });
  const attempts = await Promise.all([transfer(), transfer()]);
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 403]);
  const response = attempts.find(r => r.ok)!;
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  const resultBody = await response.json() as any;
  assert.deepEqual(Object.keys(resultBody), ["selfSignUrl"]);
  const url = new URL(resultBody.selfSignUrl);
  assert.equal(url.origin, base);
  assert.equal(url.pathname, "/business/upload");
  assert.ok(!url.href.includes(token));
  assert.ok(!url.href.includes(sha256(bytes)));
  assert.equal(mailer.sent.length, 0);
  const path = "/business/upload/self?token=" + url.searchParams.get("self");
  assert.equal((await request(await signIn("lee@example.org"), path)).status, 403);
  const opened = await request(await signIn(address), path);
  assert.equal(opened.status, 200);
  assert.equal((await opened.json() as any).pdf, sha256(bytes));
  assert.equal(mailer.sent.length, 2);
  assert.equal(modelCalls(), 0);
});

test("the local transfer accepts one exact PDF, never a changed file, expired permit or prior signature", async t => {
  const { bytes, call, advance, mailer, modelCalls } = await fixture(t);
  const localSha256 = sha256(bytes);
  for (const bad of [{ localSha256 }, { selfSign: true, localSha256: "bogus" },
    { selfSign: true, localSha256, cc: ["visitor@example.org"] }, { ...attachment, localSha256 }]) {
    assert.equal((await call("upload_form", bad)).isError, true);
  }
  const issue = async (file = bytes) => {
    const result = await call("upload_form", { selfSign: true, localSha256: sha256(file) });
    assert.ok(!result.isError, result.content?.[0]?.text);
    const { token, uploadUrl } = result.structuredContent;
    assert.ok(result.content[0].text.includes(uploadUrl));
    assert.ok(result.content[0].text.includes(token));
    return async (body = file, headers = {}) => {
      const res = await fetch(uploadUrl, {
        method: "POST", redirect: "error", body,
        headers: { authorization: "Bearer " + token, "content-type": "application/pdf", ...headers },
      });
      const reply = await res.text();
      assert.ok(!reply.includes(token) && !reply.includes(sha256(file)));
      assert.doesNotMatch(reply, /selfSignUrl|sam@example|visitor@example|Site access/);
      return res.status;
    };
  };
  const use = await issue();
  assert.equal(await use(bytes, { authorization: "" }), 403);
  assert.equal(await use(bytes, { origin: "https://other.example.org" }), 403);
  assert.equal(await use(bytes, { "content-type": "text/plain" }), 415);
  assert.equal(await use(Buffer.alloc(4 * 1024 * 1024 + 1)), 413);
  assert.equal(await use(Buffer.concat([bytes, Buffer.from("changed")])), 403);
  assert.equal(await use(), 403);
  const stale = await issue();
  advance(10);
  assert.equal(await stale(), 403);
  const sealed = readFileSync(new URL("../public/sample.pdf", import.meta.url));
  assert.equal(await (await issue(sealed))(), 400);
  assert.equal(mailer.sent.length, 0);
  assert.equal(modelCalls(), 0);
});

test("a PDF with a prior digital signature is never re-stamped by the self-sign workflow", async t => {
  const { request, signIn, base, mailer } = await fixture(t);
  const cookie = await signIn(address);
  const sealed = readFileSync(new URL("../public/sample.pdf", import.meta.url));
  const upload = await fetch(base + "/business/upload", { method: "POST", body: sealed,
    headers: { cookie, origin: base, "content-type": "application/pdf" } });
  assert.equal(upload.status, 200);
  const { proof, pdf } = await upload.json() as any;
  const result = await request(cookie, "/business/upload/self", { proof, pdf, name: "Sam Bell",
    places: [{ signer: "s1", page: 1, kind: "signature", x: 200, y: 317, w: 176, h: 33 }] });
  assert.equal(result.status, 422);
  assert.equal(mailer.sent.length, 1);
});

test("the personal upload link survives sign-in and never opens the sender's form editor", async t => {
  let chromium;
  try {
    const pw = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = pw.default ?? pw);
  } catch { return t.skip("no browser here"); }
  const { base, bytes, mailer, modelCalls } = await fixture(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 680 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  await page.route("**/*", (route: any) => route.request().url().startsWith(base + "/") ? route.continue() : route.abort());
  const entry = base + "/business/upload?self=1";
  await page.goto(base + "/pdf");
  await page.getByRole("link", { name: "Sign it myself" }).click();
  await page.getByLabel("Your email", { exact: true }).fill(address);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await page.getByLabel("Verification code").waitFor();
  await page.getByLabel("Verification code").fill(/^([0-9]{6})/.exec(mailer.sent[0]!.subject)![1]!);
  await page.waitForURL(entry);
  await page.getByRole("heading", { name: "Sign your PDF" }).waitFor();
  const file = page.locator("[data-upload] input[type=file]");
  assert.equal(await file.getAttribute("multiple"), null);
  assert.equal(await page.getByRole("button", { name: /sample listing|Upload and find/ }).count(), 0);
  assert.equal(await page.locator("[role=alert]").count(), 0);
  await file.setInputFiles({ name: "Access.pdf", mimeType: "application/pdf", buffer: bytes });
  const upload = page.waitForRequest((request: any) => request.method() === "POST");
  await page.getByRole("button", { name: "Sign it myself" }).click();
  assert.equal((await upload).url(), entry);
  await page.locator(".fe-sheet canvas").first().waitFor();
  assert.equal(await page.getByLabel("Your email", { exact: true }).inputValue(), address);
  assert.equal(await page.locator(".fe-place.placed").count(), 0);
  assert.equal(await page.getByRole("button", { name: "Review and send" }).count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const review = page.getByRole("button", { name: "Review and sign" });
  const box = await review.boundingBox();
  assert.ok(box && box.y >= 680, "review should not cover the placement tools before a signature is selected");
  await page.setViewportSize({ width: 640, height: 320 });
  const spot = page.getByRole("button", { name: /^Place my signature here/ }).last();
  await spot.evaluate((element: Element) => element.scrollIntoView({ block: "center" }));
  await spot.click();
  assert.equal(await page.locator(".fe-place.placed").count(), 1);
  await page.getByRole("button", { name: "Date", exact: true }).click();
  const dateSpot = page.getByRole("button", { name: /^Place my date here/ }).last();
  if (await dateSpot.count()) {
    await dateSpot.evaluate((element: Element) => element.scrollIntoView({ block: "center" }));
    await dateSpot.click();
  } else {
    await page.locator(".fe-sheet").first().click({ position: { x: 80, y: 80 } });
  }
  const today = await page.evaluate(() => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  });
  const dateBox = page.locator(".fe-place.placed.date");
  await dateBox.waitFor();
  assert.equal(await dateBox.locator(".fe-place-text").innerText(), today);
  assert.match(await dateBox.getAttribute("title") ?? "", /fills in when you sign/i);
  assert.equal(await dateBox.locator("input").count(), 0);
  await page.getByRole("button", { name: "Preview" }).click();
  await page.getByRole("status").filter({ hasText: "Not signed yet" }).waitFor();
  assert.equal(await page.locator(".fe-preview-note").innerText(), "Not signed yet");
  assert.equal(mailer.sent.length, 1);
  assert.equal(modelCalls(), 0);
});

test("from a chat attachment to a signed PDF, only the account holder chooses a line, signs and receives the exact copy", async t => {
  let chromium;
  try {
    const pw = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = pw.default ?? pw);
  } catch { return t.skip("no browser here"); }
  const { base, call, start, request, bytes, signIn, service, mailer, modelCalls } = await fixture(t);
  const { result, transfer } = await start();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  await page.route("**/*", (route: any) => route.request().url().startsWith(base + "/") ? route.continue() : route.abort());
  const cookie = await signIn(address);
  const [name, value] = cookie.split("=");
  await page.context().addCookies([{ url: base, name, value }]);
  const initial = mailer.sent.length;

  // The host can hand the person a review link. No mark, recipient or code
  // is passed from the AI, nor is any content from the document handed back.
  await page.setContent('<iframe id="host"></iframe>');
  const frame = page.frames()[1];
  await frame.evaluate((payload: unknown) => {
    (window as any).openai = { toolOutput: payload, openExternal: ({ href }: { href: string }) => { (window as any).opened = href; } };
  }, result.structuredContent);
  await frame.setContent(PREVIEW_HTML);
  await frame.getByRole("button", { name: "Review PDF" }).click();
  assert.equal(await frame.evaluate(() => (window as any).opened), transfer.href);
  assert.doesNotMatch(await frame.locator("body").innerText(), /Review and send|visitor@example/);
  await page.goto(transfer.href);
  await page.locator(".fe-sheet canvas").first().waitFor();
  assert.equal(page.url(), base + "/business/upload");
  assert.equal(await page.locator(".fe-place.placed").count(), 0);
  assert.equal(await page.getByLabel("Your email", { exact: true }).inputValue(), address);
  assert.ok(await page.getByLabel("Your email", { exact: true }).isEditable() === false);
  assert.equal(await page.getByRole("button", { name: "Review and send" }).count(), 0);
  await page.getByLabel("Your full name", { exact: true }).fill("Sam Bell");
  const spots = page.getByRole("button", {name: /^Place my signature here/});
  assert.equal(await spots.count(), 2);
  await spots.last().click();
  assert.equal(await page.locator(".fe-place.placed").count(), 1);
  const submit = page.waitForResponse(base + "/business/upload/self");
  await page.getByRole("button", {name: "Review and sign"}).click();
  const posted = await submit;
  assert.equal(posted.status(), 200);
  const originalBody = posted.request().postDataJSON();
  await page.waitForURL(/\/d\/[\w-]{22}$/);
  await page.getByText("Not signed yet").first().waitFor();
  const docId = new URL(page.url()).pathname.split("/").at(-1)!;
  const retry = await request(cookie, "/business/upload/self", originalBody);
  const repeated = await retry.json() as any;
  assert.equal(repeated.docId, docId);
  assert.equal(mailer.sent.length, initial, "no invitation, even to myself");
  assert.equal(repeated.url, "/d/" + docId);
  const {doc} = await service.doc(docId);
  assert.equal(doc.signers.length, 1);
  assert.equal(doc.signers[0]!.email, address);
  assert.equal(doc.from.email, address);
  assert.equal(doc.cc, undefined);
  assert.equal(doc.form?.pdf, sha256(bytes));
  assert.equal(doc.form?.places.length, 1);
  assert.equal(doc.form?.places[0]!.signer, "s1");
  assert.equal((await call("get_document", {documentId: docId})).structuredContent.signed, undefined);
  await page.getByRole("button", { name: "Continue to sign" }).click();
  await page.getByRole("button", { name: "Send me a code" }).click();
  const field = page.getByLabel("Code", { exact: true });
  await field.waitFor();
  assert.equal(mailer.sent.at(-1)!.to, address);
  const code = /\b(\d{6})\b/.exec(mailer.sent.at(-1)!.text)![1]!;
  await field.fill(code);
  await page.getByLabel("Your full name").fill("Sam Bell");
  await page.locator('input[name="agree"]').check();
  const pad = page.locator("canvas[data-pad]");
  await pad.scrollIntoViewIfNeeded();
  const box = await pad.boundingBox();
  await page.mouse.move(box.x + 15, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 15, { steps: 5 });
  await page.mouse.move(box.x + 80, box.y + 32, { steps: 5 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Sign", exact: true }).click();
  const download = page.getByRole("link", { name: "Download signed PDF" });
  await download.waitFor();
  assert.doesNotMatch(await page.locator("body").innerText(), /Request a change|Sent by Sam|Try YesDoc|Not signed yet/);
  const path = await download.getAttribute("href");
  assert.equal(path, "/d/" + docId + "/signed/1.pdf?download=1");
  const response = await page.request.get(base + path);
  assert.match(response.headers()["content-disposition"], /attachment/);
  const file = await service.sealedPdf(docId, 1);
  assert.deepEqual(await response.body(), Buffer.from(file));
  assert.equal((await service.state(docId)).status, "signed");
  const text = await readForm(file);
  assert.match(text.pages[0]!.text, /Site access acknowledgment/);
  assert.match(text.pages[0]!.text, /Sam Bell/);
  const output = (await call("get_document", {documentId: docId})).structuredContent;
  const chatDownload = new URL(output.view.pdfUrl);
  assert.equal(chatDownload.origin, base);
  assert.equal(chatDownload.pathname, "/d/" + docId + "/signed/1.pdf");
  const chatFile = await page.request.get(chatDownload.href);
  assert.match(chatFile.headers()["content-disposition"], /attachment/);
  assert.deepEqual(await chatFile.body(), Buffer.from(file));
  const completed = output.signed;
  assert.equal(completed.sha256, sha256(file));
  assert.equal(completed.sealedPdf, base + "/d/" + docId + "/signed/1.pdf");
  assert.equal(mailer.sent.filter(m => m.attachments?.length).length, 1);
  const copy = mailer.sent.at(-1)!;
  assert.deepEqual(copy.attachments![0]!.content, file);
  assert.equal(copy.replyTo, undefined);
  for (const body of [copy.text, copy.html!]) {
    assert.match(body, /You signed/);
    assert.match(body, /attach the PDF to your reply/i);
    assert.match(body, /Keep this link private/);
    assert.doesNotMatch(body, /everyone|sent by Sam|Reply to this email|visitor@example/i);
  }
  assert.ok(mailer.sent.every(m => m.to === address));
  assert.equal(modelCalls(), 0);
  const layouts = await request(cookie, "/business/upload/layouts.json");
  assert.deepEqual(await layouts.json(), { layouts: [] }, "incoming forms must not teach the business a client layout");
  await page.goto(base + "/business/upload");
  assert.equal(await page.locator(".recent-form-go").count(), 0);
  await page.locator('[data-upload] input[type=file]').setInputFiles({ name: "Access.pdf", mimeType: "application/pdf", buffer: bytes });
  await page.getByRole("button", {name: "Sign it myself"}).click();
  await page.locator(".fe-sheet canvas").first().waitFor();
  assert.equal(await page.locator(".fe-place.placed").count(), 0);
  assert.equal(await page.getByLabel("Your email", { exact: true }).inputValue(), address);
  assert.equal(modelCalls(), 0);
});
