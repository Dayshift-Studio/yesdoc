// The agreement inside the reader's chat. The reader's assistant tries
// answers and gets back what the agreement comes to, drawn by the host as
// the agreement itself. Nothing tried is kept, statements are never ticked
// here, and signing stays on the page.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { degrees, PDFDocument, rgb } from "pdf-lib";

import { fileSealKey, freezeDoc, memoryMailer, mailCodeSender, sampleListingPdf, sha256, SigningService, SqliteStore, stampForm, type DocInput } from "@yesdoc/core";

import { AGREEMENT_HTML, AGREEMENT_URI } from "../src/agreement-view.ts";
import { createApp, type AppOptions } from "../src/app.ts";
import { createAssistant } from "../src/assemble.ts";
import { createPlainReader } from "../src/plain-read.ts";
import { encodePng } from "../src/png.ts";
import { verifyPdf } from "@yesdoc/verify";
import { createSketcher } from "../src/sketch.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { examples } from "../src/examples.ts";

const KEY = "a-long-business-key";
const CONNECTOR_KEY = "a-connector-key-of-24-chars-or-more";
const home = mkdtempSync(join(tmpdir(), "yesdoc-agreement-"));
test.after(() => rmSync(home, { recursive: true, force: true }));
const sealKey = fileSealKey({ dir: join(home, "key") });

type Features = Pick<AppOptions, "assistant" | "sketcher" | "plainReader">;
async function start(t: { after(fn: () => unknown): void }, connector: "/mcp/reader" | "/mcp" = "/mcp/reader", features: Features = {}) {
  const store = new SqliteStore(":memory:");
  const mailer = memoryMailer();
  const now = () => new Date("2026-12-01T18:00:00Z");
  const from = "Dayshift Studio <sign@example.com>";
  const service = new SigningService({ store, sealKey, sender: mailCodeSender(mailer, { from }), verifyUrl: "http://yesdoc.test/check", now });
  const server: Server = createServer((req, res) => void app(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const app = createApp({ service, store, ...features, docs: memoryDocIndex(), businessKey: KEY, connectorKey: CONNECTOR_KEY, publicUrl: base, demo: false, links: { mailer, from }, now, log: () => {} });
  t.after(() => server.close());
  const signedIn = await fetch(`${base}/business/signin`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ key: KEY }) });
  const cookie = signedIn.headers.get("set-cookie")!.split(";")[0]!;
  const send = async (doc: DocInput) => {
    const sent = await fetch(`${base}/business/new`, { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ json: JSON.stringify(doc), send: "1" }) });
    return /\/business\/d\/([\w-]{22})/.exec(sent.headers.get("location") ?? "")![1]!;
  };
  let nextId = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const auth: Record<string, string> = connector === "/mcp" ? { authorization: `Bearer ${CONNECTOR_KEY}` } : {};
    const response = await fetch(base + connector, { method: "POST", headers: { "content-type": "application/json", ...auth }, body: JSON.stringify({ jsonrpc: "2.0", id: (nextId += 1), method, params }) });
    return (await response.json()) as any;
  };
  const tool = async (name: string, args: unknown = {}) => (await rpc("tools/call", { name, arguments: args })).result;
  return { base, cookie, send, rpc, tool, service, mailer };
}

async function studioBrowser(t: TestContext, features: Features = {}) {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch {
    t.skip("no browser here");
    return;
  }
  const { base, cookie, mailer, tool, send, service } = await start(t, "/mcp", features);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(6000);
  const [name, value] = cookie.split("=");
  await page.context().addCookies([{ url: base, name, value }]);
  let sends = 0;
  await page.route("**/*", (route: any) => {
    const url = route.request().url();
    if (!url.startsWith(base + "/")) return route.abort();
    if (url === base + "/business/upload/send") sends++;
    return route.continue();
  });
  return { base, page, cookie, mailer, tool, send, service, sends: () => sends };
}

async function formStudio(t: TestContext) {
  const studio = await studioBrowser(t);
  if (studio) await studio.page.goto(studio.base + "/business/upload");
  return studio;
}

test("the live brief can retry the same price after a temporary error and displays the exact cents", async t => {
  const assistant = createAssistant({ apiKey: "test", fetch: async () => assert.fail("Preview should not submit a message") });
  const studio = await studioBrowser(t, { assistant, sketcher: createSketcher() });
  if (!studio) return;
  const { base, page, cookie, mailer } = studio;
  const created = await fetch(base + "/business/build", { method: "POST", redirect: "manual", headers: { cookie }, body: new URLSearchParams() });
  assert.equal(created.status, 303);
  const at = base + created.headers.get("location");
  await page.goto(at);
  const words = "Window repair, fixed quote $1,250.50.";
  const input = page.locator("#say-text");
  const preview = page.frameLocator(".studio-window iframe");
  await preview.locator("[data-sketch]").waitFor({ state: "attached" });
  let attempts = 0;
  await page.route(at + "/sketch", (route: any) => {
    if (new URLSearchParams(route.request().postData()).get("text") === words && ++attempts === 1)
      return route.fulfill({ status: 503 });
    return route.continue();
  });
  const failed = page.waitForResponse((r: any) => r.url() === at + "/sketch" && r.status() === 503);
  await input.fill(words);
  await failed;
  await input.fill(words + " ");
  assert.match(await preview.locator(".sk-price").innerText(), /1,250\.50/);
  assert.equal(attempts, 2);
  assert.equal(mailer.sent.length, 0);
});

test("chat keeps unsent words and a slow draft redraw preserves a later edit, including on retry", async t => {
  const assistant = createAssistant({ apiKey: "test", fetch: async () => Response.json({ choices: [{ message: { content: "I have your note." } }] }) });
  const studio = await studioBrowser(t, { assistant });
  if (!studio) return;
  const { base, page, cookie } = studio;
  const sample = await fetch(base + "/business/build", { method: "POST", redirect: "manual", headers: { cookie }, body: new URLSearchParams({ sample: "1" }) });
  assert.equal(sample.status, 303);
  const at = base + sample.headers.get("location");
  const draft = base + "/live/" + at.split("/").at(-1);
  await page.goto(at);
  const message = page.locator("#say-text");
  const words = "Use the Friday appointment.";
  await message.fill(words);
  await page.route(at + "/say", (route: any) => route.abort(), { times: 1 });
  await message.press("Enter");
  await page.locator("#said .failed").waitFor();
  assert.equal(await message.inputValue(), words);
  await message.press("Enter");
  await page.getByText("I have your note.", { exact: true }).waitFor();
  assert.equal(await message.inputValue(), "");

  const review = page.frameLocator(".studio-window iframe");
  const staging = review.locator('[name="on.staging"]');
  const notes = review.locator('[name="field.notes"]');
  const query = (url: URL) => url.href.startsWith(draft + "?") && url.searchParams.has("picked");
  const slow = Promise.withResolvers<void>();
  await page.route(query, async (route: any) => {
    await slow.promise;
    await route.continue();
  }, { times: 1 });
  const started = page.waitForRequest((request: { url(): string }) => query(new URL(request.url())));
  try {
    await staging.check();
    await started;
    await notes.fill("Please use the side door.");
  } finally {
    slow.resolve();
  }
  await review.locator("#amount-staging:not(.off)").waitFor();
  assert.equal(await notes.inputValue(), "Please use the side door.");
  assert.equal(await staging.isChecked(), true);
  await page.route(query, (route: any) => route.fulfill({ status: 503 }), { times: 1 });
  await staging.uncheck();
  await review.locator("[data-update-error]").waitFor();
  await review.locator("[data-update]").click();
  await review.locator("#amount-staging.off").waitFor();
  assert.equal(await notes.inputValue(), "Please use the side door.");
  assert.equal(await staging.isChecked(), false);
  assert.equal(await review.locator("[data-update-error]").isVisible(), false);
  await page.route(draft + "/tried", (route: any) => route.abort(), { times: 1 });
  await staging.check();
  const save = review.getByRole("button", { name: "Save choices" });
  await save.waitFor();
  await save.click();
  await save.waitFor({ state: "hidden" });
  const kept = await (await fetch(draft)).text();
  assert.match(kept, /name="on\.staging" value="1" checked/);
  assert.match(kept, /Please use the side door/);
});

test("a stopped microphone drops queued and late speech, and a fresh session starts empty", async t => {
  const studio = await studioBrowser(t, { sketcher: createSketcher() });
  if (!studio) return;
  const { base, page, tool } = studio;
  const waiting = await fetch(base + "/show");
  const code = /aria-label="Code ([\d ]{11})"/.exec(await waiting.text())![1]!.replace(/ /g, "");
  const { draftId } = (await tool("start_draft", { fields: { title: "Window repair" } })).structuredContent;
  assert.equal((await tool("show_on_screen", { draftId, code })).isError, undefined);
  const said: string[] = [];
  await page.route(waiting.url + "/heard", async (route: any) => {
    said.push(new URLSearchParams(route.request().postData()).get("text")!);
    await route.fulfill({ json: null });
  });
  await page.addInitScript(() => {
    let unavailable = true;
    (window as any).SpeechRecognition = class {
      constructor() {
        if (unavailable) {
          unavailable = false;
          throw new DOMException("Not ready", "NotAllowedError");
        }
      }
      start() { (window as any).ear = this; }
      abort() { throw new DOMException("Already stopped", "InvalidStateError"); }
    };
  });
  await page.clock.install();
  await page.goto(waiting.url);
  const listen = page.locator("#screen-listen");
  const speak = (text: string) => page.evaluate((text: string) => {
    (window as any).ear.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: text } }] });
  }, text);
  await listen.click();
  assert.equal(await listen.getAttribute("aria-pressed"), "false");
  assert.match(await listen.textContent(), /Listen again/);
  await listen.click();
  const first = page.waitForResponse(waiting.url + "/heard");
  await speak("First visit");
  await first;
  await speak("Do not send");
  await listen.click();
  await speak("Late event");
  await page.clock.fastForward(2100);
  assert.equal(await page.locator(".screen-heard-words").textContent(), "");
  await listen.click();
  const second = page.waitForResponse(waiting.url + "/heard");
  await speak("Second visit");
  await second;
  assert.deepEqual(said, ["First visit", "Second visit"]);
  await page.route(waiting.url + ".json", (route: any) => route.fulfill({ status: 404 }));
  await page.clock.fastForward(5100);
  await page.getByRole("link", { name: "Open a new screen" }).waitFor();
  assert.equal(await listen.getAttribute("aria-pressed"), "false");
});

test("a second submit cannot change a pending button action and plain notes recover from a malformed reply", async t => {
  const studio = await studioBrowser(t, { plainReader: createPlainReader({ apiKey: "test", fetch: async () => Response.error() }) });
  if (!studio) return;
  const { page, base, mailer } = studio;
  await page.goto(base + "/business/new?form=1&sample=1");
  const form = page.locator("form.draft");
  const secondAllowed = await form.evaluate((form: HTMLFormElement) => {
    form.requestSubmit(form.querySelector<HTMLButtonElement>("button[name=more]")!);
    return form.dispatchEvent(new SubmitEvent("submit", {
      submitter: form.querySelector<HTMLButtonElement>("button[name=send]"), bubbles: true, cancelable: true,
    }));
  });
  assert.equal(secondAllowed, false);
  await page.waitForURL(base + "/business/new");
  assert.equal(mailer.sent.length, 0);
  await page.route("**/plain-read.json?rev=1", (route: any) => route.fulfill({ json: {
    sender: { name: "Dana", notes: [] }, signer: { name: "Sam", notes: [] },
  } }));
  await page.route("**/plain-read.json?rev=1", (route: any) => route.fulfill({ json: { sender: {} } }), { times: 1 });
  await form.locator("button[name=send]").click();
  await page.waitForURL(/\/business\/d\/[\w-]{22}/);
  await page.locator("#plain-read").getByRole("button", { name: "Try again" }).click();
  await page.locator("#plain-read.ready").waitFor();
  assert.equal(mailer.sent.length, 1);
});

// The sender and the customer share each baseline in a two-column invoice.
// Reading in plain text order would put the wrong address into the invitation.
async function invoiceUpload(signature = true, logo = false) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  page.drawRectangle({ x: 44, y: 761, width: 515, height: 6, color: rgb(0.12, 0.42, 0.26) });
  if (logo) {
    const { encodePng } = await import("@yesdoc/core");
    const pixels = Buffer.alloc(48 * 16 * 4, Buffer.from([23, 91, 83, 255]));
    page.drawImage(await doc.embedPng(encodePng(48, 16, pixels)), { x: 188, y: 722, width: 96, height: 32 });
  }
  const write = (text: string, x: number, y: number, size = 12) => page.drawText(text, { x, y, size });
  write("INVOICE", 44, 730, 22);
  write("Invoice #", 390, 730);
  write("INV-847", 486, 730);
  write("FROM", 44, 650);
  write("BILL TO", 322, 650);
  write("Larch Electric Ltd.", 44, 630);
  write("Annette Paul", 322, 630);
  write("billing@example.com", 44, 612);
  write("annette@example.org", 322, 612);
  write("Description", 44, 550);
  write("Amount", 490, 550);
  write("Service call", 44, 525);
  write("$180.00", 490, 525);
  write("GST (5%)", 355, 490);
  write("$9.00", 490, 490);
  write("Total CAD", 355, 465);
  write("$189.00", 490, 465);
  if (signature) write("Signature: ___________________________", 44, 410);
  return { name: "export_82953.pdf", mimeType: "application/pdf", buffer: Buffer.from(await doc.save()) };
}

async function openInvoiceForApproval(page: any, logo = false) {
  await page.locator('[data-upload] input[type=file]').setInputFiles(await invoiceUpload(false, logo));
  await page.getByRole("button", { name: /Upload and find signature spots/ }).click();
  // Rendering the source and reading its contact run independently. Verify
  // both before changing modes, which hides the original page.
  await page.locator(".fe-sheet canvas").first().waitFor();
  await page.locator(".fe-contact").getByText("annette@example.org", { exact: true }).waitFor();
  const convert = page.getByRole("button", { name: "Create a YesDoc", exact: true });
  await convert.click();
  await page.getByRole("button", { name: "Use as signer" }).click();
  return convert;
}

test("Form Studio requires approval of the exact embedded logo before sharing it with a proposal", async t => {
  const studio = await formStudio(t);
  if (!studio) return;
  const { page, base, mailer } = studio;
  await openInvoiceForApproval(page, true);
  const branding = page.getByLabel(/Use this PDF.s branding/);
  await branding.check();
  const review = page.getByRole("button", { name: "Review YesDoc" });
  const url = base + "/business/upload/approval";
  const [response] = await Promise.all([page.waitForResponse(url), review.click()]);
  assert.equal(response.status(), 422);
  assert.match(response.headers()["cache-control"], /no-store/);
  const { logo } = await response.json();
  const image = page.getByRole("img", { name: "Image found in your PDF" });
  assert.equal(await image.getAttribute("src"), logo.src);
  assert.match(logo.src, /^data:image\/png;base64,/);
  assert.equal(sha256(Buffer.from(logo.src.split(",")[1], "base64")), logo.sha);
  const wrong = await page.request.post(url, {
    headers: { origin: base }, data: { ...response.request().postDataJSON(), approvedLogo: "0".repeat(64) },
  });
  assert.equal(wrong.status(), 422);
  const confirm = page.getByLabel("Use this image as my logo");
  assert.equal(await confirm.isChecked(), false);
  await confirm.check();
  await branding.uncheck();
  assert.ok(await confirm.isHidden());
  await branding.check();
  assert.equal(await confirm.isChecked(), false);
  await confirm.check();
  const [accepted] = await Promise.all([page.waitForResponse(url), review.click()]);
  await page.waitForURL(/\/business\/proposed\/web-[\w-]{22}$/);
  const submission = accepted.request().postDataJSON();
  assert.match(submission.sendId, /^[a-f0-9]{32}$/);
  const repeat = await page.request.post(url, { headers: { origin: base }, data: submission });
  assert.equal(repeat.status(), 200);
  assert.equal(base + (await repeat.json()).url, page.url());
  const changed = await page.request.post(url, { headers: { origin: base }, data: { ...submission, title: "Changed after review" } });
  assert.equal(changed.status(), 409);
  const brand = (await page.locator('link[href^="/brand/"]').getAttribute("href")).replace(/\.css$/, "");
  const published = await page.request.get(base + brand + "/logo");
  assert.equal(sha256(await published.body()), logo.sha);
  assert.equal((await page.request.get(base + brand + "/choice/1")).status(), 404);
  assert.equal(mailer.sent.length, 0);
});

test("Form Studio reads a two-column invoice and asks who signs before using a billing contact", async (t) => {
  const studio = await formStudio(t);
  if (!studio) return;
  const { page, mailer, sends } = studio;
  await page.locator('[data-upload] input[type=file]').setInputFiles(await invoiceUpload());
  await page.getByRole("button", { name: /Upload and find signature spots/ }).click();
  await page.locator(".fe-sheet canvas").first().waitFor();
  const title = page.getByLabel("Title", { exact: true });
  await page.locator(".fe-contact").waitFor();
  assert.equal(await title.inputValue(), "Invoice #INV-847");
  assert.equal(await page.getByLabel("Your business", { exact: true }).inputValue(), "Larch Electric Ltd.");
  const name = page.getByLabel("Signer 1 full name");
  const email = page.getByLabel("Signer 1 email");
  assert.equal(await name.inputValue(), "");
  assert.equal(await email.inputValue(), "");
  const suggestion = page.locator(".fe-contact");
  assert.match(await suggestion.innerText(), /Annette Paul/);
  assert.doesNotMatch(await suggestion.innerText(), /billing@example/);
  await suggestion.getByRole("button", { name: "Use as signer" }).click();
  assert.equal(await name.inputValue(), "Annette Paul");
  assert.equal(await email.inputValue(), "annette@example.org");
  assert.equal(await page.getByLabel(/Copy others when signed/).inputValue(), "");
  await page.getByRole("button", { name: "Review and send" }).click();
  const dialog = page.getByRole("dialog", { name: "Review before sending" });
  assert.match(await dialog.innerText(), /annette@example.org/);
  assert.equal(sends(), 0);
  assert.equal(mailer.sent.length, 0);
  await dialog.getByRole("button", { name: "Send for signing" }).click();
  await page.waitForURL(/\/business\/d\/[\w-]{22}/);
  assert.deepEqual(mailer.sent.map((mail) => mail.to), ["annette@example.org"]);
});

test("Form Studio respects manual corrections while the invoice text is loading", async (t) => {
  const studio = await formStudio(t);
  if (!studio) return;
  const { page, mailer } = studio;
  let resume!: () => void;
  const pause = new Promise<void>(resolve => { resume = resolve; });
  await page.route("**/static/pdf-details.js", async (route: any) => { await pause; await route.continue(); });
  await page.locator('[data-upload] input[type=file]').setInputFiles(await invoiceUpload());
  await page.getByRole("button", { name: /Upload and find signature spots/ }).click();
  const title = page.getByLabel("Title", { exact: true });
  const signer = page.getByLabel("Signer 1 full name");
  try {
    await title.fill("Service authorization");
    await signer.fill("A different signer");
  } finally { resume(); }
  await page.getByRole("button", { name: "Create a YesDoc", exact: true }).waitFor();
  assert.equal(await title.inputValue(), "Service authorization");
  assert.equal(await signer.inputValue(), "A different signer");
  assert.equal(await page.locator(".fe-contact").isVisible(), false);
  assert.equal(await page.getByLabel("Signer 1 email").inputValue(), "");
  assert.equal(mailer.sent.length, 0);
});

test("an invoice without a signature line becomes a branded editable YesDoc, never a second bill", async (t) => {
  const studio = await formStudio(t);
  if (!studio) return;
  const { page, base, mailer, sends } = studio;
  await page.setViewportSize({ width: 390, height: 844 });
  const convert = await openInvoiceForApproval(page);
  assert.equal(await page.getByLabel("Description 1").inputValue(), "Service call");
  assert.equal(await page.getByLabel("Unit price 1").inputValue(), "180.00");
  assert.match(await page.locator(".fe-native-total").innerText(), /189\.00/);
  await page.getByLabel("Description 1").fill("Service call and inspection");
  await page.getByRole("button", { name: "Sign this PDF" }).click();
  assert.equal(await page.locator(".fe-place.placed").count(), 0);
  await convert.click();
  assert.equal(await page.getByLabel("Description 1").inputValue(), "Service call and inspection");
  assert.equal(await page.getByLabel("Signer 1 email").inputValue(), "annette@example.org");
  await page.getByLabel(/Use this PDF.s branding/).check();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await page.getByRole("button", { name: "Review YesDoc" }).click();
  await page.waitForURL(/\/business\/proposed\/web-[\w-]{22}$/);
  assert.equal(sends(), 0);
  assert.equal(mailer.sent.length, 0);
  const preview = page.locator("article.preview");
  assert.match(await preview.innerText(), /Service call and inspection/);
  assert.match(await preview.innerText(), /189\.00/);
  assert.match(await preview.innerText(), /\(CAD\)/);
  assert.match(await preview.innerText(), /GST \(5%\)/);
  const style = await page.locator('link[href^="/brand/"]').getAttribute("href");
  assert.match(style, /^\/brand\/[a-f0-9]{64}\.css/);
  await page.getByRole("button", { name: "Send to the client" }).click();
  await page.waitForURL(/\/business\/d\/[\w-]{22}/);
  assert.deepEqual(mailer.sent.map(m => m.to), ["annette@example.org"]);
  const signer = await page.context().browser().newPage();
  try {
    await signer.goto(page.url().replace("/business/d/", "/d/").split("?")[0]);
    assert.equal(await signer.locator('link[href^="/brand/"]').getAttribute("href"), style);
    assert.match(await signer.locator("body").innerText(), /Service call and inspection/);
    assert.equal(await signer.locator('a[href*="/form.pdf"]').count(), 0);
  } finally {
    await signer.close();
  }
  await page.goto(base + "/business/upload");
  assert.equal(await page.locator("[data-form-studio]").getAttribute("data-sender-name"), "");
});

test("Form Studio restores the correct filename and PDF after undoing a same-client swap", async (t) => {
  const studio = await formStudio(t);
  if (!studio) return;
  const { page, base } = studio;
  const first = Buffer.from(await sampleListingPdf());
  const revision = await stampForm(first, [], []);
  revision.getPage(0).drawText("Revised", { x: 50, y: 760, size: 10 });
  const updated = Buffer.from(await revision.save());
  const preview = async (name: string, bytes: Buffer, select: () => Promise<void>) => {
    const [drawn] = await Promise.all([page.waitForResponse(base + "/form/" + sha256(bytes) + ".pdf"), select()]);
    assert.ok((await drawn.body()).equals(bytes));
    assert.equal(await page.locator(".fe-file-head strong").innerText(), name);
  };
  await preview("First.pdf", first, async () => {
    await page.locator('[data-upload] input[type=file]').setInputFiles({ name: "First.pdf", mimeType: "application/pdf", buffer: first });
    await page.getByRole("button", { name: /Upload and find signature spots/ }).click();
  });
  const swap = page.getByRole("button", { name: /Swap PDF/i });
  const replace = async () => {
    const [picker] = await Promise.all([page.waitForEvent("filechooser"), swap.click()]);
    await picker.setFiles({ name: "Updated.pdf", mimeType: "application/pdf", buffer: updated });
  };
  await preview("Updated.pdf", updated, replace);
  await preview("First.pdf", first, () => page.getByRole("button", { name: "Undo" }).click());
  await preview("Updated.pdf", updated, replace);
  assert.match([await swap.innerText(), await swap.getAttribute("title")].join(" "), /same client/i);
  assert.equal(studio.sends(), 0);
});

test("a rotated image-only scan can be placed manually, reviewed on a phone, signed and reused as a layout", async t => {
  const studio = await formStudio(t);
  if (!studio) return;
  const { base, page, mailer, service, sends } = studio;
  const doc = await PDFDocument.create();
  const raw = doc.addPage([400, 600]);
  raw.setRotation(degrees(90));
  const image = await doc.embedPng(encodePng({ w: 2, h: 2, rgba: new Uint8Array(16).fill(255) }));
  raw.drawImage(image, { x: 0, y: 0, width: 400, height: 600 });
  const buffer = Buffer.from(await doc.save());
  await page.locator('[data-upload] input[type=file]').setInputFiles({ name: "Scan.pdf", mimeType: "application/pdf", buffer });
  await page.getByRole("button", { name: /Upload and find signature spots/ }).click();
  await page.getByLabel("Signer 1 full name").fill("Sam Park");
  await page.getByLabel("Signer 1 email").fill("sam@example.test");
  await page.locator(".fe-sheet canvas").waitFor();
  assert.equal(await page.locator(".fe-place.placed").count(), 0);
  const review = page.getByRole("button", { name: "Review and send", exact: true });
  await review.click();
  assert.equal(sends(), 0);
  assert.equal(await page.getByRole("dialog").count(), 0);
  const sheet = page.locator(".fe-sheet");
  const { width, height } = await sheet.boundingBox();
  assert.ok(Math.abs(width / height - 1.5) < 0.02);
  await sheet.click({ position: { x: width * 0.8, y: height * 0.6 } });
  await review.click();
  await page.getByRole("dialog").getByRole("button", { name: "Send for signing" }).click();
  await page.waitForURL("**/business/d/**");
  const id = /\/d\/([\w-]{22})/.exec(page.url())![1]!;
  const { form } = (await service.doc(id)).doc;
  assert.equal(form?.pdf, sha256(buffer));
  assert.equal(form.coordinates, "display");
  assert.equal(form.places.length, 1);
  const place = form.places[0]!;
  assert.equal(place.kind, "signature");
  assert.ok(Math.abs(place.x + place.w / 2 - 480) < 2);
  assert.ok(Math.abs(place.y + place.h / 2 - 160) < 2);
  assert.equal(mailer.sent.length, 1);
  const signer = await page.context().browser().newPage({ viewport: { width: 390, height: 844 } });
  signer.setDefaultTimeout(7000);
  await signer.goto(base + "/d/" + id);
  await signer.locator('[data-coordinates="display"] canvas').waitFor();
  await signer.getByRole("button", { name: "Continue to sign" }).click();
  await signer.getByRole("button", { name: "Send me a code" }).waitFor();
  // The frozen review also imports PDF.js. Don't let its late request
  // consume the error intended for the subsequent code entry page.
  await signer.locator('[data-coordinates="display"] canvas').waitFor();
  await signer.route("**/static/pdfjs/pdf.min.mjs", (route: any) => route.abort(), { times: 1 });
  await signer.getByRole("button", { name: "Send me a code" }).click();
  const retry = signer.getByRole("button", { name: "Retry preview" });
  await retry.waitFor();
  const code = /\b(\d{6})\b/.exec(mailer.sent.at(-1)!.text)![1]!;
  await signer.getByLabel("Code", { exact: true }).fill(code);
  await signer.getByLabel("Your full name").fill("Sam Park");
  await signer.locator('input[name="agree"]').check();
  const pad = signer.locator("canvas[data-pad]");
  await pad.scrollIntoViewIfNeeded();
  const box = await pad.boundingBox();
  await signer.mouse.move(box.x + 12, box.y + 12);
  await signer.mouse.down();
  await signer.mouse.move(box.x + 96, box.y + 36, { steps: 6 });
  await signer.mouse.up();
  // Fail once more, after attaching the viewer toolbar. Reopening the
  // preview must not reset the verification code, consent or signature.
  await signer.evaluate(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: any[]) {
      if (this.closest(".form-canvas-wrap")) {
        HTMLCanvasElement.prototype.getContext = original;
        throw new Error("Page drawing failed");
      }
      return Reflect.apply(original, this, args);
    } as typeof original;
  });
  await retry.click();
  await retry.waitFor();
  assert.equal(await signer.locator(".form-toolbar").count(), 0);
  await retry.click();
  await signer.locator('[data-coordinates="display"] canvas').waitFor();
  assert.equal(await signer.locator(".form-toolbar").count(), 1);
  assert.equal(await signer.getByLabel("Code", { exact: true }).inputValue(), code);
  assert.equal(await signer.getByLabel("Your full name").inputValue(), "Sam Park");
  assert.equal(await signer.locator('input[name="agree"]').isChecked(), true);
  await signer.getByRole("button", { name: "Sign", exact: true }).click();
  const download = signer.getByRole("link", { name: "Download the sealed PDF" });
  const pdf = await (await signer.request.get(base + await download.getAttribute("href"))).body();
  assert.equal((await verifyPdf(pdf)).status, "intact");
  const bitmap = execFileSync("pdftoppm", ["-singlefile", "-gray", "-r", "72", "-"], { input: pdf, stdio: "pipe", cwd: tmpdir(), timeout: 15_000 });
  const header = Buffer.from("P5\n600 400\n255\n");
  assert.ok(bitmap.subarray(0, header.length).equals(header));
  const pixels = bitmap.subarray(header.length);
  const ink = [...pixels.keys()].filter(i => pixels[i]! < 200);
  assert.ok(ink.length > 50);
  assert.ok(ink.every(i => Math.abs(i % 600 - 480) <= 88 && Math.abs(Math.floor(i / 600) - 240) <= 15));
  assert.deepEqual(Buffer.from(await service.formPdf(form.pdf)), buffer);
  const seed = await (await page.request.get(base + "/business/upload/doc/" + id + "?mode=from",
    { headers: { "X-YesDoc-Layout": "display" } })).json();
  assert.deepEqual(seed.places, form.places);
  assert.equal(seed.pages[0].width, 600);
  assert.equal(seed.pages[0].height, 400);
  assert.doesNotMatch(JSON.stringify(seed), /Sam Park|sam@example|Scan\.pdf/);
});

test("a full 60-page packet bounds preview memory and honors a jump requested before page 60 loads", async t => {
  const studio = await studioBrowser(t);
  if (!studio) return;
  const { service, page, base } = studio;
  const doc = await PDFDocument.create();
  for (let i = 1; i <= 60; i++) doc.addPage([612, 792]).drawText("Page " + i, { x: 50, y: 740 });
  const { pdf } = await service.upload(await doc.save());
  const { docId } = await service.create({
    yesdoc: 1, title: "Work order and exhibits", date: "2026-12-01", currency: "CAD",
    from: { name: "Lee Repairs" }, to: { name: "Jo Park" },
    parts: [{ kind: "text", id: "work", text: "Approve the attached work order." }],
    signers: [{ id: "jo", name: "Jo Park", email: "jo@example.test" }],
    form: { pdf, places: [{ signer: "jo", kind: "signature", page: 60, x: 306, y: 100, w: 120, h: 30 }] },
  });
  const signer = await page.context().browser().newPage({ deviceScaleFactor: 2, reducedMotion: "reduce" });
  await signer.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const guide = document.querySelector<HTMLButtonElement>(".form-guide-btn:not(.quiet)");
      if (!guide) return;
      observer.disconnect();
      guide.click();
      document.body.dataset.jump = document.querySelector(".form-count")?.textContent ?? "";
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  await signer.goto(base + "/d/" + docId);
  await signer.locator(".form-sheet:last-child .form-spot-focus").waitFor({ timeout: 15000 });
  assert.match(await signer.locator("body").getAttribute("data-jump"), /Loading page 60/);
  assert.equal(await signer.locator(".form-count").textContent(), "60 pages");
  assert.equal(await signer.locator("[data-form] canvas").count(), 60);
  const pixels = await signer.locator("[data-form] canvas").evaluateAll((canvases: HTMLCanvasElement[]) =>
    canvases.reduce((sum, c) => sum + c.width * c.height, 0));
  assert.ok(pixels > 0 && pixels <= 32_000_000);
  assert.equal(await signer.locator(".form-spot-focus").evaluate((spot: HTMLElement) => spot.style.left), "50%");
});

test("Form Studio retries an unavailable PDF preview without losing recipients or placements", async t => {
  const studio = await formStudio(t);
  if (!studio) return;
  const { page, mailer, sends } = studio;
  await page.route("**/form/*.pdf", (route: any) => route.abort(), { times: 1 });
  await page.getByRole("button", { name: "Try a sample listing agreement" }).click();
  const retry = page.getByRole("button", { name: "Retry preview" }).first();
  await retry.waitFor();
  for (const [index, name, email] of [[1, "Pat Olson", "pat@example.com"], [2, "Jo Olson", "jo@example.com"]] as const) {
    await page.getByLabel(`Signer ${index} full name`).fill(name);
    await page.getByLabel(`Signer ${index} email`).fill(email);
  }
  const positions = () => page.locator(".fe-place.placed").evaluateAll((spots: HTMLElement[]) =>
    spots.map(({ style }) => [style.left, style.bottom, style.width, style.height]));
  const original = await positions();
  assert.ok(original.length > 0);
  const review = page.getByRole("button", { name: "Review and send", exact: true });
  await review.click();
  assert.match(await page.getByRole("alert").filter({ hasText: /Retry the unavailable/ }).innerText(), /preview/);
  assert.equal(await page.getByRole("dialog").count(), 0);
  await retry.click();
  await page.locator(".fe-page:not(.shut) .fe-blank").first().waitFor({ state: "hidden" });
  assert.ok(await page.locator(".fe-sheet canvas").count() > 0);
  assert.deepEqual(await positions(), original);
  await review.click();
  const dialog = page.getByRole("dialog", { name: "Review before sending" });
  const summary = await dialog.innerText();
  for (const recipient of ["Pat Olson", "pat@example.com", "Jo Olson", "jo@example.com"])
    assert.ok(summary.includes(recipient), recipient);
  await dialog.getByRole("button", { name: "Go back" }).click();
  assert.equal(sends(), 0);
  assert.equal(mailer.sent.length, 0);
});

test("Form Studio confirms unassigned spots before sending and reuses only the layout for a new client", async (t) => {
  const studio = await formStudio(t);
  if (!studio) return;
  const { page, mailer, sends } = studio;
  await page.getByRole("button", { name: "Try a sample listing agreement" }).click();
  await page.getByLabel("Your business", { exact: true }).fill("Sample Realty");
  await page.getByText("Note and expiry", { exact: true }).click();
  await page.getByLabel(/Short note for signers/).fill("Pat and Jo, please check the listing price.");
  await page.getByLabel("Signer 1 full name").fill("Pat Olson");
  await page.getByLabel("Signer 1 email").fill("pat@example.com");
  await page.getByLabel("Signer 2 full name").fill("Jo Olson");
  await page.getByLabel("Signer 2 email").fill("jo@example.com");
  await page.getByLabel(/Copy others when signed/).fill("records@example.com");
  await page.getByRole("button", { name: /^Remove .* Initials$/ }).first().click();
  const layout = () => page.locator(".fe-place.placed").evaluateAll((spots: HTMLElement[]) =>
    spots.map(({ className, style }) => [className, style.left, style.bottom, style.width, style.height]),
  );
  const original = await layout();
  const count = await page.locator(".fe-place.open:not(.faint)").count();
  assert.ok(count > 0);
  const unassigned = new RegExp("\\b" + count + " unassigned spots?\\b", "i");
  const status = await page.locator(".fe-status").innerText();
  assert.match(status, unassigned);
  assert.match(status, /review/i);
  assert.doesNotMatch(status, /ready to send/i);

  const review = page.getByRole("button", { name: "Review and send", exact: true });
  const expiry = page.getByLabel("Offer expires (optional)");
  await expiry.fill("2020-01-01T10:30");
  await review.click();
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.match(await page.getByRole("alert").filter({ hasText: /future/ }).innerText(), /future/);
  assert.equal(await expiry.evaluate((el: HTMLInputElement) => document.activeElement === el), true);
  assert.equal(sends(), 0);
  assert.equal(mailer.sent.length, 0);
  await expiry.fill("");
  assert.deepEqual(await layout(), original);
  await review.click();
  const dialog = page.getByRole("dialog", { name: "Review before sending" });
  const summary = await dialog.innerText();
  assert.match(summary, unassigned);
  for (const recipient of ["Pat Olson", "pat@example.com", "Jo Olson", "jo@example.com", "records@example.com"]) {
    assert.ok(summary.includes(recipient), recipient);
  }
  await dialog.getByRole("button", { name: "Go back" }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(sends(), 0);
  assert.equal(mailer.sent.length, 0);
  await review.click();
  const confirm = dialog.getByRole("button", { name: "Send for signing" });
  const leaveBlank = dialog.getByRole("checkbox", { name: /Leave (?:this spot|these spots) blank/ });
  assert.ok(await confirm.isDisabled());
  // The provider accepted both invitations but the browser lost the
  // response. Reconfirming from this editor should open the saved record.
  let saved: string | undefined;
  await page.route("**/business/upload/send", async (route: any) => {
    const response = await route.fetch();
    saved = (await response.json()).docId;
    await route.abort();
  }, { times: 1 });
  await leaveBlank.check();
  await confirm.click();
  await page.getByText(/Couldn’t confirm the result/).waitFor();
  assert.ok(saved);
  assert.equal(mailer.sent.length, 2);
  await review.click();
  await leaveBlank.check();
  await confirm.click();
  await page.waitForURL(/\/business\/d\/[\w-]{22}/);
  assert.equal(new URL(page.url()).pathname, "/business/d/" + saved);
  await page.getByRole("heading", { name: "The form they sign" }).waitFor();
  assert.equal(sends(), 1);
  assert.deepEqual(mailer.sent.map((mail) => mail.to).sort(), ["jo@example.com", "pat@example.com"]);

  await page.getByRole("link", { name: "Use for a new client" }).click();
  await page.getByRole("heading", { name: /Choose the new client.s PDF/ }).waitFor();
  const upload = page.locator("[data-upload]");
  assert.ok(await page.locator("[data-editor]").isHidden());
  const file = upload.locator('input[type="file"]');
  assert.equal(await file.inputValue(), "");
  await file.setInputFiles({ name: "New Listing.pdf", mimeType: "application/pdf", buffer: Buffer.from(await sampleListingPdf()) });
  await upload.getByRole("button", { name: /Upload and find signature spots/ }).click();
  assert.equal(await page.getByLabel("Title", { exact: true }).inputValue(), "New Listing");
  for (const label of ["Signer 1 full name", "Signer 1 email", "Signer 2 full name", "Signer 2 email", /Copy others when signed/, /Short note for signers/]) {
    assert.equal(await page.getByLabel(label).inputValue(), "", String(label));
  }
  assert.deepEqual(await layout(), original);
  assert.equal(await page.locator(".fe-place.open:not(.faint)").count(), count);
  assert.equal(sends(), 1);

  const apply = page.getByRole("button", { name: "Apply saved layout" });
  const applyLayout = async () => {
    await apply.click();
    await page.locator('[aria-busy="true"]').filter({ hasText: "Apply saved layout" }).waitFor({ state: "hidden" });
  };
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await applyLayout();
  assert.deepEqual(await layout(), original);
  const keepFields = async (reason: string) => {
    const before = await layout();
    assert.ok(before.length > 0);
    if (await apply.isVisible()) {
      await applyLayout();
      await page.getByRole("alert").filter({ hasText: /page count or size/i }).waitFor();
    }
    assert.deepEqual(await layout(), before, reason);
  };
  await page.route(studio.base + "/business/upload/pages", (route: any) => route.fulfill({ json: { pageCount: 1 } }), { times: 1 });
  const removePage = page.getByRole("button", { name: "Remove page 1" });
  await removePage.click();
  await page.getByText(/Couldn’t verify every page/).waitFor();
  assert.equal(await page.locator(".fe-page").count(), 2);
  assert.deepEqual(await layout(), original);
  await removePage.click();
  await page.locator(".fe-page").nth(1).waitFor({ state: "detached" });
  await keepFields("a saved two-page layout cannot replace the remaining page's fields");
  await page.getByRole("button", { name: "Undo" }).click();
  assert.deepEqual(await layout(), original);
  await page.getByRole("button", { name: "Move page 1 down" }).click();
  await page.locator(".fe-page").first().locator(".fe-place.placed.signature").first().waitFor();
  assert.ok(await apply.isHidden(), "same-size pages in a different order must not silently receive old assignments");

  // Page count alone is insufficient. Enlarge just the second page of the same sample.
  const resized = await stampForm(await sampleListingPdf(), [], []);
  resized.getPage(1).setSize(792, 1008);
  await page.goto(studio.base + "/business/upload");
  await file.setInputFiles({ name: "Larger page.pdf", mimeType: "application/pdf", buffer: Buffer.from(await resized.save()) });
  await upload.getByRole("button", { name: /Upload and find signature spots/ }).click();
  await apply.waitFor();
  await keepFields("a saved layout cannot be used on different page dimensions");
  assert.equal(sends(), 1);
});

const booking = (): DocInput => examples("2026-12-01").find((example) => example.slug === "photography-booking")!.doc as DocInput;
const part = (view: any, id: string) => view.parts.find((one: any) => one.id === id);

test("on a phone, changes update the terms, a failed refresh can be retried, and the recipient can sign", async (t) => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch {
    return t.skip("no browser here");
  }
  const { base, send, mailer, service } = await start(t);
  const doc = booking();
  doc.parts.push(
    { kind: "ladder", id: "refunds", from: "wedding-date", rungs: [{ id: "early", before: 30, percent: 100 }, { id: "late", before: 0, percent: 0 }] },
    { kind: "term", id: "term", months: 12, starts: { field: "wedding-date", days: 0 }, renews: true, noticeDays: 30 },
  );
  const id = await send(doc);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(`${base}/d/${id}`);
  const date = page.getByLabel("What is the wedding date?", { exact: true });
  await date.fill("2027-06-12");
  await date.blur();
  await page.locator("#s-refunds").getByText("2027-05-13").waitFor();
  await page.locator("#s-term").getByText("2028-06-11").waitFor();

  const refreshUrl = `**/d/${id}?*`;
  await page.route(refreshUrl, (route: any) => route.abort());
  await date.fill("2027-07-14");
  await date.blur();
  const retry = page.getByRole("button", { name: "Refresh agreement" });
  await retry.waitFor();
  assert.ok(await page.getByRole("button", { name: "Continue to sign" }).isDisabled());
  assert.equal(await date.inputValue(), "2027-07-14");
  await page.unroute(refreshUrl);
  await retry.click();
  await page.locator("#s-refunds").getByText("2027-06-14").waitFor();
  await page.locator("#s-term").getByText("2028-07-13").waitFor();
  await page.locator("#s-payments").getByText("2027-06-30").waitFor();
  await page.getByLabel("Where is it?", { exact: true }).fill("The Old Mill");
  await page.getByLabel("We have read the cancellation terms.", { exact: true }).check();
  await page.getByRole("button", { name: "Continue to sign" }).click();
  const frozenPdf = page.getByRole("link", { name: "Its PDF" });
  await frozenPdf.waitFor();
  assert.equal(await frozenPdf.getAttribute("href"), `/d/${id}/v/1.pdf`);
  assert.equal((await page.request.get(`${base}${await frozenPdf.getAttribute("href")}`)).headers()["content-type"], "application/pdf");
  await page.getByRole("button", { name: "Send me a code" }).click();
  const code = /\b(\d{6})\b/.exec(mailer.sent.at(-1)!.text)![1]!;
  await page.getByLabel("Code", { exact: true }).fill(code === "000000" ? "111111" : "000000");
  await page.getByLabel("Your full name").fill("Alex Kim");
  const agree = page.locator('input[name="agree"]');
  const sign = page.getByRole("button", { name: "Sign", exact: true });
  await agree.check();
  await sign.click();
  await page.locator("#pad-warning").waitFor();
  const pad = page.locator("canvas[data-pad]");
  await pad.scrollIntoViewIfNeeded();
  const box = await pad.boundingBox();
  await page.mouse.move(box.x + 15, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 40, { steps: 5 });
  await page.mouse.up();
  await page.locator("#pad-warning").waitFor({ state: "hidden" });
  await sign.click();
  await page.locator("#sign .notice.error:focus").waitFor();
  assert.equal(await page.getByLabel("Your full name").inputValue(), "Alex Kim");
  assert.ok(JSON.parse(await page.locator('input[name="mark"]').inputValue())[0].length >= 2);
  await page.getByLabel("Code", { exact: true }).fill(code);
  await agree.check();
  await sign.click();
  const download = page.getByRole("link", { name: "Download the sealed PDF" });
  await download.waitFor();
  assert.equal(await download.getAttribute("href"), `/d/${id}/signed/1.pdf?download=1`);
  assert.equal((await service.state(id)).status, "signed");
});

test("the reader's connector offers the agreement as a page the host can draw", async (t) => {
  const { rpc, base } = await start(t);
  const init = (await rpc("initialize", { protocolVersion: "2025-06-18" })).result;
  assert.ok(init.capabilities.resources);
  assert.ok(init.capabilities.extensions["io.modelcontextprotocol/ui"]);
  const tools = (await rpc("tools/list")).result.tools;
  const shared = tools.find((one: any) => one.name === "ask_sender");
  assert.match(shared.description, /anyone with the agreement link/i);
  assert.match(shared.description, /Request a change/);
  for (const name of ["leave_notes", "try_answers"]) {
    const entry = tools.find((one: any) => one.name === name);
    assert.equal(entry._meta.ui.resourceUri, AGREEMENT_URI);
    assert.equal(entry._meta["openai/outputTemplate"], AGREEMENT_URI);
  }
  // Reading draws nothing by itself: the first thing the person sees already has the notes.
  assert.equal(tools.find((one: any) => one.name === "read_agreement")._meta, undefined);
  assert.deepEqual((await rpc("resources/list")).result.resources.map((one: any) => one.uri), [AGREEMENT_URI]);
  const read = (await rpc("resources/read", { uri: AGREEMENT_URI })).result.contents[0];
  assert.equal(read.mimeType, "text/html;profile=mcp-app");
  assert.equal(read.text, AGREEMENT_HTML);
  // The card may call this server from inside the host's frame, and the server lets it.
  assert.deepEqual(read._meta.ui.csp.connectDomains, [base]);
  assert.deepEqual(read._meta["openai/widgetCSP"].connect_domains, [base]);
  const asked = await fetch(`${base}/mcp/reader`, { method: "OPTIONS", headers: { origin: "null", "access-control-request-method": "POST", "access-control-request-headers": "content-type" } });
  assert.equal(asked.status, 204);
  assert.equal(asked.headers.get("access-control-allow-origin"), "*");
  // A chat's frame is another site, and the card posts from it.
  const across = await fetch(`${base}/mcp/reader`, { method: "POST", headers: { origin: "https://abc.claudemcpcontent.com", "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) });
  assert.equal(across.status, 200);
  assert.equal(across.headers.get("access-control-allow-origin"), "*");
  // Everything else still refuses a form sent from another site.
  assert.equal((await fetch(`${base}/business/signin`, { method: "POST", headers: { origin: "https://elsewhere.example", "content-type": "application/x-www-form-urlencoded" }, body: "key=x" })).status, 403);
  // The page loads nothing from anywhere.
  assert.doesNotMatch(AGREEMENT_HTML, /<script[^>]+src=|<link|@import|innerHTML/);
  // The card's script is written inside a template literal, where a lone backslash vanishes: it must still parse.
  const script = /<script>([\s\S]*)<\/script>/.exec(AGREEMENT_HTML)?.[1] ?? "";
  assert.ok(script.length > 1000);
  assert.doesNotThrow(() => new Function(script), "the card's script parses");
  // The script is written inside a template string: a lone backslash there is lost, and "/^https?:\/\//" became
  // "/^https?:/" plus a comment, which is always true. Every address test must reach the card as written.
  assert.doesNotMatch(AGREEMENT_HTML, /\/\^https\?:\/\//);
  assert.match(AGREEMENT_HTML, /\/\^https\?:\\\/\\\/\/\.test\(view\.link\)/);
  assert.equal((await rpc("resources/read", { uri: "ui://yesdoc/other.html" })).error.code, -32002);
});

test("trying answers works out the total, the schedule, what appears and what is left, and keeps nothing", async (t) => {
  const { send, tool, service, base } = await start(t);
  const id = await send(booking());
  const link = `${base}/d/${id}`;

  const first = (await tool("try_answers", { link })).structuredContent.view;
  assert.equal(first.title, "Wedding photography booking");
  assert.equal(first.totals.at(-1).value, "$3,800.00");
  assert.equal(part(first, "album-cover").hidden, true);
  assert.equal(first.toTick, 1);
  const packages = part(first, "coverage").items;
  assert.deepEqual(packages.filter((item: any) => item.pick === "one").map((item: any) => item.on), [false, true]);
  assert.ok(packages[0].features.length);

  const tried = await tool("try_answers", { link, answers: { group: { Coverage: "pkg-half" }, on: { album: true, "extra-hours": true }, qty: { "extra-hours": 2 }, field: { "wedding-date": "2027-06-12", venue: "The Old Mill" }, ack: { "ack-cancel": true } } });
  assert.equal(tried.isError, undefined, tried.content[0].text);
  const view = tried.structuredContent.view;
  // 2,200 + 2 x 350 + 750
  assert.equal(view.totals.at(-1).value, "$3,650.00");
  assert.equal(part(view, "album-cover").hidden, undefined);
  assert.deepEqual(
    part(view, "payments").steps.map((step: any) => [step.amount, /2027-\d\d-\d\d/.exec(step.due ?? "")?.[0]]),
    [["$1,095.00", undefined], ["$2,555.00", "2027-05-29"], [undefined, "2027-07-24"]],
  );
  assert.equal(view.todo.length, 1);
  assert.match(view.todo[0], /cover for the album/);
  // For a voice call: what to say and the next thing to ask, worked out from the agreement.
  assert.deepEqual(tried.structuredContent.spoken, {
    say: "That comes to 3,650 dollars, and 1,095 dollars of it is due on signing.",
    ask: "Do you want the second photographer, for 600 dollars?",
    about: "second",
    answerAs: "on",
    stillOpen: 3,
  });
  // A statement is never ticked from the chat, whatever is sent.
  assert.equal(view.toTick, 1);
  assert.equal(view.answers.ack, undefined);
  assert.match(tried.content[0].text, /total is \$3,650\.00/);
  assert.match(tried.content[0].text, /1 statement for your person to read and tick themselves/);

  // The link carries the answers to the page, without the tick.
  const sign = new URL(view.signUrl);
  assert.equal(sign.pathname, `/d/${id}`);
  assert.equal(sign.searchParams.get("group.Coverage"), "pkg-half");
  assert.equal(sign.searchParams.get("qty.extra-hours"), "2");
  assert.equal(sign.searchParams.get("field.wedding-date"), "2027-06-12");
  assert.equal(sign.searchParams.get("field.venue"), "The Old Mill");
  assert.equal([...sign.searchParams.keys()].some((key) => key.startsWith("ack.")), false);
  const page = await (await fetch(view.signUrl, { headers: { accept: "text/html" } })).text();
  assert.match(page, /\$3,650\.00/);
  assert.match(page, />The Old Mill</);

  // An answer the sender does not allow is set aside and said, and the rest stand.
  const wrong = (await tool("try_answers", { link, answers: { qty: { "extra-hours": 9 }, on: { second: true } } })).structuredContent.view;
  assert.equal(wrong.problems.length, 1);
  assert.equal(wrong.totals.at(-1).value, "$4,400.00");

  // Nothing was kept: the document is as it was sent.
  const state = await service.state(id);
  assert.equal(state.status, "open");
  assert.equal(state.lastN, 0);
  assert.equal((await service.audit(id)).lines.length, 1);
});

test("the first read ends with the agreement drawn once, the notes beside the parts, and the notes follow to the page with the answers", async (t) => {
  const { send, tool, base } = await start(t);
  const id = await send(booking());
  const link = `${base}/d/${id}`;
  const read = await tool("read_agreement", { link });
  assert.equal(read.structuredContent.view, undefined);
  const left = await tool("leave_notes", { link, summary: "A standard booking. One date to watch.", notes: [{ at: "cancel", flag: "attention", note: "Inside 90 days of the wedding the deposit is gone the moment you sign." }, { at: "album", note: "The album adds $750 and a cover question." }] });
  assert.equal(left.isError, undefined, left.content[0].text);
  const view = left.structuredContent.view;
  assert.equal(view.notes.summary, "A standard booking. One date to watch.");
  assert.deepEqual(view.notes.at.cancel, [{ flag: "attention", note: "Inside 90 days of the wedding the deposit is gone the moment you sign.", n: 2 }]);
  assert.equal(view.notes.at.album.length, 1);
  // The card keeps calling with the private link, so the notes stay through every answer.
  const key = left.structuredContent.privateLink;
  assert.equal(view.link, key);
  const again = (await tool("try_answers", { link: key, answers: { on: { album: true }, field: { venue: "The Old Mill" } } })).structuredContent.view;
  assert.equal(again.notes.at.cancel.length, 1);
  const sign = new URL(again.signUrl);
  assert.equal(sign.pathname, new URL(key).pathname);
  assert.equal(sign.searchParams.get("on.album"), "1");
  // Nothing worth a note still shows the agreement, and the plain link shows no notes.
  assert.equal((await tool("try_answers", { link })).structuredContent.view.notes, undefined);
  const none = (await tool("leave_notes", { link, notes: [] })).structuredContent;
  assert.equal(none.view.title, "Wedding photography booking");
  assert.equal(none.view.notes, undefined);
  assert.equal(none.privateLink, undefined);

  // Opening the sign link asks once whether to show the notes, then lands on the page with the notes and the answers.
  const ask = await fetch(again.signUrl, { headers: { accept: "text/html" } });
  const asked = await ask.text();
  const action = /action="([^"]+\/show[^"]*)"/.exec(asked)![1]!.replace(/&amp;/g, "&");
  assert.match(action, /on\.album=1/);
  const shown = await fetch(base + action, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "" });
  const to = shown.headers.get("location")!;
  assert.match(to, new RegExp(`^/d/${id}\\?picked=1`));
  const page = await (await fetch(base + to, { headers: { accept: "text/html", cookie: shown.headers.get("set-cookie")!.split(";")[0]! } })).text();
  assert.match(page, /Inside 90 days of the wedding the deposit is gone/);
  assert.match(page, />The Old Mill</);
});

// A signature as the pad draws it.
const MARK = [[[100, 150], [400, 60], [700, 200], [900, 120]]];
const ANSWERED = { group: { Coverage: "pkg-half" }, field: { "wedding-date": "2027-06-12", venue: "The Old Mill" } };

test("copy recipients stay with the sender and receive the sealed PDF without appearing on the shared link or reader tools", async (t) => {
  const { send, tool, base, service, mailer, cookie } = await start(t);
  const copy = { name: "Copy Desk", email: "copy-desk@example.test" };
  const id = await send({ ...booking(), cc: [copy] });
  const link = `${base}/d/${id}`;
  async function checkReaders(status: "open" | "signed") {
    const data = await (await fetch(link + "/doc.json")).json() as { status: string; document: DocInput };
    const result = await tool("read_agreement", { link });
    assert.equal(data.status, status);
    assert.equal(result.structuredContent.agreement.status, status);
    assert.equal(data.document.cc, undefined);
    assert.equal(result.structuredContent.agreement.document.cc, undefined);
    const page = await fetch(link, { headers: { accept: "text/html" } });
    const record = await fetch(link + "/record.json");
    assert.ok(page.ok && record.ok);
    assert.doesNotMatch(JSON.stringify([data, result, await page.text(), await record.json()]), /Copy Desk|copy-desk@example\.test/);
    const sender = await fetch(`${base}/business/d/${id}`, { headers: { cookie } });
    assert.ok((await sender.text()).includes(copy.email));
    const own = await fetch(base + "/mcp", {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${CONNECTOR_KEY}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_document", arguments: { documentId: id } } }),
    });
    assert.deepEqual((await own.json() as any).result.structuredContent.document.cc, [copy]);
  }
  await checkReaders("open");
  assert.ok(!mailer.sent.some(mail => mail.to === copy.email));
  const { n } = await service.freeze(id, 1, { ...ANSWERED, ack: { "ack-cancel": true } });
  const { challengeId } = await service.requestCode(id, n);
  const code = /^\s{4}(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
  await service.sign(id, { challengeId, code, typedName: "Alex Kim", mark: MARK, agree: true });
  await checkReaders("signed");
  const sent = mailer.sent.filter(mail => mail.to === copy.email);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0]!.attachments?.[0]?.content, await service.sealedPdf(id));
});

for (const endpoint of ["/mcp/reader", "/mcp"] as const)
test(`the person signs in the card, with a pass the model is never given and a code sent to them (${endpoint})`, async (t) => {
  const { send, tool: dispatch, base, service, mailer } = await start(t, endpoint);
  const tool = (name: string, args: Record<string, unknown>) => dispatch(name, name === "try_answers" ? { ...args, perspective: "reader" } : args);
  const id = await send(booking());
  const link = `${base}/d/${id}`;
  const lastCode = () => /^\s{4}(\d{6})$/m.exec(mailer.sent.findLast((mail: any) => mail.subject.includes("code"))!.text)![1]!;

  // The pass rides beside the drawn result, not in what the model reads.
  const drawn = await tool("try_answers", { link, answers: ANSWERED });
  const pass = drawn._meta["yesdoc/pass"];
  assert.match(pass, /^\d+\.[\w-]{20,}$/);
  assert.equal(drawn.structuredContent.view.sign.rev, 1);
  assert.doesNotMatch(JSON.stringify([drawn.content, drawn.structuredContent]), new RegExp(pass.split(".")[1]));
  assert.doesNotMatch(JSON.stringify((await tool("read_agreement", { link }))), /yesdoc\/pass/);

  // Without the card's pass, nothing here signs: not with none, a made-up one, or another document's.
  const other = (await tool("try_answers", { link: `${base}/d/${await send(booking())}` }))._meta["yesdoc/pass"];
  const answers = { ...ANSWERED, ack: { "ack-cancel": true } };
  for (const bad of [undefined, "", `${Date.now() + 60_000}.${"a".repeat(43)}`, other]) {
    const no = await tool("card_start_signing", { link, ...(bad === undefined ? {} : { pass: bad }), rev: 1, answers });
    assert.equal(no.isError, true);
    assert.equal(no.structuredContent.code, "card_only");
    assert.equal((await tool("card_send_code", { link, pass: bad, n: 1 })).structuredContent.code, "card_only");
    assert.equal((await tool("card_sign", { link, pass: bad, challenge: "x", code: "000000", name: "Alex Kim", mark: MARK, agree: true })).structuredContent.code, "card_only");
  }
  assert.equal((await service.state(id)).status, "open");
  assert.equal(mailer.sent.filter((mail: any) => mail.subject.includes("code")).length, 0);

  // The statement has to be ticked, by the person in the card: an assistant's try never ticks it.
  const unticked = await tool("card_start_signing", { link, pass, rev: 1, answers: ANSWERED });
  assert.equal(unticked.isError, true);
  assert.equal(unticked.structuredContent.code, "unanswered");
  assert.equal((await tool("try_answers", { link, answers })).structuredContent.view.toTick, 1);

  const begun = (await tool("card_start_signing", { link, pass, rev: 1, answers })).structuredContent;
  assert.equal(begun.signing.n, 1);
  assert.match(begun.signing.consent, /agree/i);
  assert.equal(begun.signing.pdf, `${link}/v/1.pdf`);
  assert.equal(part(begun.signing.view, "venue").value, ANSWERED.field.venue);
  assert.equal((await service.state(id)).status, "frozen");

  const sent = (await tool("card_send_code", { link, pass, n: 1 })).structuredContent;
  assert.match(sent.sentTo, /^a•+@example.com$/);
  assert.equal(sent.demoCode, undefined);
  const wrong = await tool("card_sign", { link, pass, challenge: sent.challenge, code: "000000", name: "Alex Kim", mark: MARK, agree: true });
  assert.equal(wrong.isError, true);
  assert.equal(wrong.structuredContent.code, "code_wrong");
  const signed = (await tool("card_sign", { link, pass, challenge: sent.challenge, code: lastCode(), name: "Alex Kim", mark: MARK, agree: true })).structuredContent;
  assert.equal(signed.signed, true);
  assert.match(signed.view.closed, /signed/);
  assert.equal(signed.view.sign, undefined);
  assert.equal((await service.state(id)).status, "signed");
  // The record says where it was signed.
  const { lines } = await service.audit(id);
  assert.match(JSON.stringify(lines.find((line) => line.kind === "signed")), /agreement card in the signer's chat/);
  const record = await (await fetch(link + "/record.json")).json() as any;
  assert.deepEqual(record.entries.find((e: any) => e.kind === "signed").by, { side: "signer", via: "card" });
});

test("one connection renders private notes, keeps them during host-proxied choices and drafts a request without sending", async t => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch { return t.skip("no browser here"); }
  const { send, tool, rpc, base, service, mailer } = await start(t, "/mcp");
  const id = await send(booking());
  const link = `${base}/d/${id}`;
  const mailCount = mailer.sent.length;
  const { tools } = (await rpc("tools/list")).result;
  const { _meta } = tools.find((item: any) => item.name === "leave_notes");
  const { text: html } = (await rpc("resources/read", { uri: _meta["openai/outputTemplate"] })).result.contents[0];
  const read = await tool("read_agreement", { link });
  const at = read.structuredContent.anchors.find((a: any) => a.id === "cancel").id;
  const note = "Your venue has not confirmed your date yet.";
  const left = await tool("leave_notes", { link, notes: [{ at, note, ask: "Ask for the deposit back if the venue cancels" }] });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 735, height: 980 } });
  page.setDefaultTimeout(5000);
  const calls: any[] = [], prompts: string[] = [];
  await page.exposeFunction("bridge", (name: string, args: any) => {
    calls.push({ name, args });
    return tool(name, args);
  });
  await page.exposeFunction("followUp", (message: { prompt: string }) => prompts.push(message.prompt));
  // Simulate a chat host that requires all calls to go through its own connection.
  await page.route("**/mcp/reader", (route: any) => route.abort());
  await page.evaluate((result: any) => {
    const host = window as any;
    host.openai = { toolOutput: result.structuredContent, toolResponseMetadata: result._meta, callTool: host.bridge, sendFollowUpMessage: host.followUp };
  }, left);
  await page.setContent(html);
  await page.getByText(note).waitFor();
  await page.locator('input[name="on.album"]').check();
  await page.getByText("Which cover for the album?").waitFor();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, "try_answers");
  assert.equal(calls[0].args.link, left.structuredContent.privateLink);
  assert.equal(calls[0].args.perspective, "reader");
  assert.ok(await page.getByText(note).isVisible());
  await page.locator(".note-ask").click();
  await page.getByText("Draft requested in chat").waitFor();
  assert.match(prompts[0]!, /exact message.*who could see it.*approval/);
  assert.doesNotMatch(prompts[0]!, /\/notes\/|Your venue/);
  assert.equal(calls.length, 1);
  assert.equal((await service.state(id)).asks.length, 0);
  assert.equal(mailer.sent.length, mailCount);
  const preview = await tool("try_answers", { link });
  assert.ok(preview.structuredContent.view.sender);
  assert.doesNotMatch(JSON.stringify(preview), /Your venue|yesdoc\/pass/);
  assert.equal((await tool("ask_sender", { link, text: "Can the deposit carry over?" })).structuredContent.sent, true);
  const record = await (await fetch(link + "/record.json")).json() as any;
  assert.deepEqual(record.entries.find((e: any) => e.kind === "asked").by, { side: "signer", via: "agent" });
  assert.doesNotMatch(JSON.stringify(record), /Your venue|\/notes\//);
});

test("in a browser, the page draws the agreement, asks the host for new totals on each answer, and opens the reader's page to sign", async (t) => {
  let chromium;
  try {
    // Not a dependency: the test runs where a browser happens to be, and is skipped elsewhere.
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch {
    return t.skip("no browser here");
  }
  const { send, tool, base } = await start(t);
  const id = await send(booking());
  const link = `${base}/d/${id}`;
  const first = (await tool("try_answers", { link })).structuredContent.view;

  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  // A stand-in for the chat: it frames the page, hands it the tool result, and passes its tool calls on.
  await page.exposeFunction("callTool", (name: string, args: unknown) => tool(name, args));
  await page.setContent(`<iframe id="app" style="width:700px;height:900px"></iframe><script>
    window.opened = []; window.calls = [];
    const frame = document.getElementById("app");
    window.addEventListener("message", async (event) => {
      const m = event.data; if (!m || m.jsonrpc !== "2.0") return;
      const reply = (result) => frame.contentWindow.postMessage({ jsonrpc: "2.0", id: m.id, result }, "*");
      if (m.method === "ui/initialize") reply({ hostContext: { theme: "light" } });
      else if (m.method === "ui/notifications/initialized") frame.contentWindow.postMessage({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: window.first }, "*");
      else if (m.method === "tools/call") { window.calls.push(m.params); reply(await window.callTool(m.params.name, m.params.arguments)); }
      else if (m.method === "ui/open-link") { window.opened.push(m.params.url); reply({}); }
    });
  </script>`);
  await page.evaluate(({ first, html }: { first: unknown; html: string }) => {
    (window as any).first = { structuredContent: { view: first } };
    (document.getElementById("app") as HTMLIFrameElement).srcdoc = html;
  }, { first, html: AGREEMENT_HTML });
  // This host's frame does not let the card reach the server itself, so every call goes through the host.
  await page.route("**/mcp/reader", (route: any) => route.abort());
  const app = page.frameLocator("#app");
  await app.locator("h1").filter({ hasText: "Wedding photography booking" }).waitFor();
  assert.equal(await app.locator(".card").count(), 2);
  assert.match(await app.locator(".totals .total").innerText(), /\$3,800\.00/);
  assert.equal(await app.getByText("Which cover for the album?").count(), 0);

  // Picking the album brings its question and moves the total and the schedule.
  await app.locator('input[name="on.album"]').check();
  await app.getByText("Which cover for the album?").waitFor();
  assert.match(await app.locator(".totals .total").innerText(), /\$4,550\.00/);
  await app.locator(".card").first().click();
  await app.locator(".card.on").filter({ hasText: "Half day" }).waitFor();
  await app.locator('input[name="field.wedding-date"]').fill("2027-06-12");
  await app.locator('input[name="field.wedding-date"]').blur();
  await app.getByText("2027-05-29").waitFor();
  assert.match(await app.locator(".totals .total").innerText(), /\$2,950\.00/);
  // Both edits happen before the host replies to either. The latest total
  // and handoff link must include both changes.
  await app.locator("#root").evaluate((root: HTMLElement) => {
    root.querySelector<HTMLInputElement>('input[name="on.extra-hours"]')!.click();
    const quantity = root.querySelector<HTMLInputElement>('input[name="qty.extra-hours"]')!;
    quantity.value = "2";
    quantity.dispatchEvent(new Event("change", { bubbles: true }));
    // The next field is still being typed when the quantity's preview arrives.
    const venue = root.querySelector<HTMLInputElement>('input[name="field.venue"]')!;
    venue.focus();
    venue.value = "A new venue";
    venue.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await app.locator("#root:not(.busy)").waitFor();
  assert.equal(await app.getByLabel("Where is it?").inputValue(), "A new venue");
  await app.getByLabel("Where is it?").blur();
  await app.locator(".totals .total").filter({ hasText: "$3,650.00" }).waitFor();
  const calls = await page.evaluate(() => (window as any).calls);
  assert.ok(calls.every((call: any) => call.name === "try_answers" && call.arguments.link === link));

  // The sender's words are text, never markup.
  assert.equal(await app.locator("#root script, #root img, #root a").count(), 0);

  // The page is still one press away for anyone who would rather sign there.
  await app.getByRole("button", { name: "Open the page instead" }).click();
  await page.waitForFunction(() => (window as any).opened.length > 0);
  const opened = await page.evaluate(() => (window as any).opened);
  assert.equal(opened.length, 1);
  const sign = new URL(opened[0]);
  assert.equal(sign.searchParams.get("on.album"), "1");
  assert.equal(sign.searchParams.get("group.Coverage"), "pkg-half");
  assert.equal(sign.searchParams.get("field.wedding-date"), "2027-06-12");
  assert.equal(sign.searchParams.get("field.venue"), "A new venue");
  assert.equal(sign.searchParams.get("on.extra-hours"), "1");
  assert.equal(sign.searchParams.get("qty.extra-hours"), "2");

  // A quantity the server has not priced must never carry the old price into signing.
  await app.getByRole("radio", { name: "Linen" }).check();
  await app.locator("#root:not(.busy)").waitFor();
  await app.getByRole("checkbox", { name: /read the cancellation/ }).check();
  const quantity = app.getByLabel("Quantity for Extra hours");
  const signHere = app.getByRole("button", { name: "Sign here" });
  const handoff = app.getByRole("button", { name: "Open the page instead" });
  assert.ok(await signHere.isEnabled());
  for (const value of ["", "5", "2.5"]) {
    await quantity.fill(value);
    await quantity.blur();
    assert.ok(await signHere.isDisabled());
    assert.ok(await handoff.isDisabled());
    assert.equal(await quantity.getAttribute("aria-invalid"), "true");
    assert.match(await app.getByRole("alert").innerText(), /whole number from 1 to 4/);
    assert.match(await app.locator(".foot").innerText(), /last valid amounts/);
  }
  // An unrelated answer refresh must not silently reset the invalid field.
  await app.getByRole("radio", { name: "Leather" }).check();
  await app.locator("#root:not(.busy)").waitFor();
  assert.equal(await quantity.inputValue(), "2.5");
  assert.ok(await signHere.isDisabled());
  await page.evaluate(() => {
    const host = window as any;
    const call = host.callTool;
    host.callTool = (...args: unknown[]) => new Promise(resolve => { host.resume = () => resolve(call(...args)); });
  });
  await quantity.fill("3");
  await quantity.blur();
  await page.waitForFunction(() => Boolean((window as any).resume));
  assert.ok(await signHere.isDisabled());
  assert.ok(await handoff.isDisabled());
  await page.evaluate(() => (window as any).resume());
  await app.locator(".totals .total").filter({ hasText: "$4,000.00" }).waitFor();
  assert.ok(await signHere.isEnabled());
  assert.equal(await app.getByRole("alert").count(), 0);
  await handoff.click();
  await page.waitForFunction(() => (window as any).opened.length === 2);
  assert.equal(new URL(await page.evaluate(() => (window as any).opened[1])).searchParams.get("qty.extra-hours"), "3");
});

test("a sender can preview quantities on comparison cards without changing the client's agreement", async t => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch (error) {
    if (process.env.PLAYWRIGHT_MODULE) throw error;
    return t.skip("no browser here");
  }
  const { base, send, tool } = await start(t);
  const doc = booking();
  const coverage = doc.parts.find(part => part.kind === "lines")!;
  coverage.items[1]!.qtyRange = { min: 1, max: 3 };
  const link = base + "/d/" + await send(doc);
  const sender = async (name: string, args: unknown) => {
    const response = await fetch(base + "/mcp", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + CONNECTOR_KEY },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    return (await response.json() as any).result;
  };
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 740 } });
  page.setDefaultTimeout(4000);
  await page.exposeFunction("callTool", sender);
  await page.evaluate((toolOutput: unknown) => {
    (window as any).openai = { toolOutput, callTool: (window as any).callTool };
  }, (await sender("try_answers", { link })).structuredContent);
  await page.setContent(AGREEMENT_HTML);
  assert.equal(await page.locator(".card").count(), 2);
  assert.match(await page.locator(".head").innerText(), /Client preview/);
  const qty = page.getByLabel(/Quantity for Full day/);
  assert.equal(await qty.count(), 1);
  await qty.fill("2");
  await qty.blur();
  await page.locator(".totals .total").filter({ hasText: "$7,600.00" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Sign here" }).count(), 0);
  assert.equal(await page.getByRole("checkbox", { name: /read the cancellation/ }).count(), 0);
  assert.equal((await tool("try_answers", { link })).structuredContent.view.totals.at(-1).value, "$3,800.00");
});

test("a second signer can finish a legacy change with the exact schedule the first signer reviewed", async t => {
  const { send, tool, service, base } = await start(t);
  const doc = booking();
  doc.signers.push({ id: "s2", name: "Jules Park", email: "jules@example.com" });
  const id = await send(doc);
  const link = `${base}/d/${id}`;
  const snapshot = await service.doc(id);
  const answers = { ...ANSWERED, ack: { "ack-cancel": true } };
  // Legacy change orders froze the quote without applying any receipts.
  // Replay what the card receives from storage, including a paid deposit.
  const { frozen, fingerprint } = freezeDoc(snapshot.doc, answers, 2,
    { k: 1, since: 1, note: "More time", wasTotalCents: 200000, changes: ["One extra hour"] });
  const at = "2026-12-01T17:00:00Z";
  const signer = doc.signers[0]!;
  snapshot.state.status = "frozen";
  snapshot.state.lastN = snapshot.state.rev = 2;
  snapshot.state.version = { n: 2, pdf: "original", rev: 2, fingerprint,
    signatures: [{ signer: signer.id, typedName: signer.name, sealed: "first", proof: "Test email code", at }] };
  snapshot.state.stepPayments.push({ p: 1, kind: "payment", step: "deposit", amountCents: 60000, settles: 60000,
    paidOn: "2026-12-01", method: "wire", source: "recorded", at });
  t.mock.method(service, "doc", async () => snapshot);
  t.mock.method(service, "version", async () => frozen);
  const drawn = await tool("try_answers", { link });
  const schedule = drawn.structuredContent.view.parts.find((part: any) => part.id === "payments");
  assert.equal(schedule.steps[0].amount, "$660.00");
  assert.doesNotMatch(drawn.structuredContent.spoken.say, /of it is due/);
  const started = await tool("card_start_signing", { link, pass: drawn._meta["yesdoc/pass"], rev: 2, answers });
  assert.equal(started.structuredContent.ok, true);
  assert.equal(started.structuredContent.signing.n, 2);
  assert.equal(started.structuredContent.signing.signers[0].id, "s2");
});

test("a chat card switching agreements drops late previews, signing permission and pending signing errors", async t => {
  const studio = await studioBrowser(t);
  if (!studio) return;
  const { send, base, page, mailer } = studio;
  const open = async (title: string) => {
    const link = base + "/d/" + await send({ ...booking(), title });
    const reply = await page.request.post(base + "/mcp/reader", { data: {
      jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "try_answers", arguments: { link, answers: ANSWERED } },
    } });
    return (await reply.json()).result;
  };
  const first = await open("First booking");
  const second = await open("Second booking");
  const invited = mailer.sent.length;
  await page.route("**/mcp/reader", (route: any) => route.abort());
  await page.evaluate((initial: any) => {
    const host = window as any;
    host.openai = {
      toolOutput: initial.structuredContent,
      toolResponseMetadata: initial._meta,
      callTool: (name: string) => new Promise((resolve, reject) => { host.pending = { name, resolve, reject }; }),
    };
    host.show = (next: any) => {
      host.openai.toolOutput = next.structuredContent;
      host.openai.toolResponseMetadata = next._meta;
      window.dispatchEvent(new Event("openai:set_globals"));
    };
  }, first);
  await page.setContent(AGREEMENT_HTML);
  await page.locator('input[name="on.album"]').check();
  await page.waitForFunction(() => (window as any).pending?.name === "try_answers");
  await page.evaluate(async ({ previous, next }: any) => {
    const host = window as any;
    host.show({ structuredContent: next.structuredContent });
    host.pending.resolve(previous);
    await new Promise(requestAnimationFrame);
  }, { previous: first, next: second });
  assert.equal(await page.locator("h1").innerText(), "Second booking");
  const sign = page.getByRole("button", { name: "Sign here" });
  assert.equal(await sign.count(), 0);
  await page.evaluate((next: any) => (window as any).show(next), second);
  await page.locator('input[name="ack.ack-cancel"]').check();
  await sign.click();
  await page.waitForFunction(() => (window as any).pending?.name === "card_start_signing");
  await page.evaluate(async (next: any) => {
    const host = window as any;
    host.show(next);
    host.pending.reject(new Error("Previous request failed"));
    await new Promise(requestAnimationFrame);
  }, first);
  assert.equal(await page.locator("h1").innerText(), "First booking");
  assert.equal(await page.locator('input[name="ack.ack-cancel"]').isChecked(), false);
  assert.equal(await page.locator("#root").getAttribute("aria-busy"), "false");
  assert.doesNotMatch(await page.locator("#root").innerText(), /That did not work/);
  assert.equal(mailer.sent.length, invited);
});

test("custom ids leave consent unticked in both the card and page, and preserve the exact answer", async t => {
  const studio = await studioBrowser(t);
  if (!studio) return;
  const { send, base, page, service } = studio;
  const doc = booking();
  doc.parts = [
    { kind: "lines", id: "work", items: [
      { id: "basic", kind: "choice", group: "toString", text: "Basic", features: ["One print"], qty: 1, unitCents: 1000 },
      { id: "pair", kind: "choice", group: "toString", text: "Pair", features: ["Two prints"], qty: 1, unitCents: 1800 },
    ] },
    { kind: "field", type: "text", id: "__proto__", ask: "Delivery location" },
    { kind: "acknowledge", id: "constructor", text: "I have read the delivery terms." },
  ];
  const id = await send(doc);
  const link = base + "/d/" + id;
  const reply = await page.request.post(base + "/mcp/reader", {
    data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: {
      name: "try_answers", arguments: { link, answers: { field: { ["__proto__"]: "Shop" } } },
    } },
  });
  const { result } = await reply.json();
  await page.evaluate((out: any) => {
    (window as any).openai = { toolOutput: out.structuredContent, toolResponseMetadata: out._meta };
  }, result);
  await page.setContent(AGREEMENT_HTML);
  const consent = page.locator('input[name="ack.constructor"]');
  assert.equal(await consent.isChecked(), false);
  assert.equal(await page.getByRole("button", { name: "Sign here" }).isDisabled(), true);
  await consent.check();
  assert.equal(await page.getByRole("button", { name: "Sign here" }).isEnabled(), true);

  await page.goto(link + "?picked=1");
  assert.equal(await consent.isChecked(), false);
  const field = page.locator('[name="field.__proto__"]');
  assert.equal(await field.inputValue(), "");
  await field.fill("Main office");
  await consent.check();
  await page.getByRole("button", { name: "Continue to sign" }).click();
  await page.getByRole("button", { name: "Send me a code" }).waitFor();
  const frozen = await service.version(id, 1);
  const saved = frozen.parts.find(p => p.kind === "field");
  assert.ok(saved?.kind === "field" && saved.value === "Main office");
});

test("in a browser, a second signer reviews the first signer's frozen terms and signs them in the card", async (t) => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch {
    return t.skip("no browser here");
  }
  const { send, tool, base, service, mailer } = await start(t);
  const doc = booking();
  doc.signers.push({ id: "s2", name: "Jules Park", email: "jules@example.com" });
  const id = await send(doc);
  const link = `${base}/d/${id}`;
  // The host hands the card the whole result, pass and all.
  const first = await tool("try_answers", { link, answers: ANSWERED });
  const otherAnswers = { ...ANSWERED, field: { ...ANSWERED.field, venue: "The Lakeside Hall" }, ack: { "ack-cancel": true } };
  const other = await tool("try_answers", { link, answers: otherAnswers });
  const pass = other._meta["yesdoc/pass"];
  await tool("card_start_signing", { link, pass, rev: 1, answers: otherAnswers });
  const request = (await tool("card_send_code", { link, pass, n: 1, signer: "s2" })).structuredContent;
  const otherCode = /^\s{4}(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
  assert.ok((await tool("card_sign", { link, pass, challenge: request.challenge, code: otherCode, name: "Jules Park", mark: MARK, agree: true })).structuredContent.signed);

  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 760, height: 1000 }, deviceScaleFactor: process.env.YESDOC_SHOT ? 2 : 1 });
  await page.exposeFunction("callTool", (name: string, args: unknown) => tool(name, args));
  await page.setContent(`<iframe id="app" style="width:700px;height:2400px;border:0"></iframe><script>
    window.opened = []; window.calls = []; window.told = [];
    const frame = document.getElementById("app");
    window.addEventListener("message", async (event) => {
      const m = event.data; if (!m || m.jsonrpc !== "2.0") return;
      const reply = (result) => frame.contentWindow.postMessage({ jsonrpc: "2.0", id: m.id, result }, "*");
      if (m.method === "ui/initialize") reply({ hostContext: { theme: "light" } });
      else if (m.method === "ui/notifications/initialized") frame.contentWindow.postMessage({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: window.first }, "*");
      else if (m.method === "tools/call") { window.calls.push(m.params.name); reply(await window.callTool(m.params.name, m.params.arguments)); }
      else if (m.method === "ui/update-model-context") { window.told.push(m.params); reply({}); }
      else if (m.method === "ui/open-link") { window.opened.push(m.params.url); reply({}); }
    });
  </script>`);
  await page.evaluate(({ first, html }: { first: unknown; html: string }) => {
    (window as any).first = first;
    (document.getElementById("app") as HTMLIFrameElement).srcdoc = html;
  }, { first, html: AGREEMENT_HTML });
  const app = page.frameLocator("#app");
  const start_ = app.getByRole("button", { name: "Sign here" });
  await start_.waitFor();
  // Not until the statement is ticked, by the person.
  assert.equal(await start_.isDisabled(), true);
  await app.locator('input[name="ack.ack-cancel"]').check();
  await app.getByRole("button", { name: "Sign here" }).click();
  await app.getByText(/Another signer has signed this version/).waitFor();
  assert.equal(await app.getByLabel("Where is it?").inputValue(), "The Lakeside Hall");
  assert.equal(await app.getByLabel("Where is it?").isDisabled(), true);
  assert.equal(await app.locator('input[name="ack.ack-cancel"]').isChecked(), false);
  assert.equal(await app.locator('input[name="agree"]').count(), 0);
  await app.locator('input[name="ack.ack-cancel"]').check();
  await start_.click();
  await app.getByRole("button", { name: "Email me a code" }).waitFor();
  await app.getByRole("button", { name: "Review PDF · version 1" }).click();
  await page.waitForFunction(() => (window as any).opened.length === 1);
  await app.locator('input[name="agree"]').check();
  await app.locator('input[name="name"]').fill("Alex Kim");
  const box = (await app.locator("canvas.pad").boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 20, { steps: 5 });
  await page.mouse.move(box.x + 240, box.y + box.height - 20, { steps: 5 });
  await page.mouse.up();
  await app.getByRole("button", { name: "Email me a code" }).evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await app.locator('input[name="code"]').waitFor();
  assert.equal(mailer.sent.filter((mail) => mail.subject.includes("code")).length, 2);
  // What was typed and drawn is still there after the code is sent.
  assert.equal(await app.locator('input[name="name"]').inputValue(), "Alex Kim");
  if (process.env.YESDOC_SHOT) await page.screenshot({ path: `${process.env.YESDOC_SHOT}/8-sign-in-the-card.png`, clip: { x: 0, y: 0, width: 720, height: 1500 } });
  await app.locator('input[name="code"]').fill("000000");
  await app.getByRole("button", { name: "Sign", exact: true }).click();
  await app.getByText(/That code doesn't match/).waitFor();
  const code = /^\s{4}(\d{6})$/m.exec(mailer.sent.findLast((mail: any) => mail.subject.includes("code"))!.text)![1]!;
  await app.locator('input[name="code"]').fill(code);
  await app.getByRole("button", { name: "Sign", exact: true }).click();
  await app.getByText("Signed. Thank you.").waitFor();
  assert.equal((await service.state(id)).status, "signed");
  assert.equal(await app.getByRole("button", { name: "Sign here" }).count(), 0);
  // The assistant is told only that its person signed. It never saw the pass, the code or the tick.
  const told = await page.evaluate(() => (window as any).told);
  assert.equal(told.length, 1);
  // The card reached the server itself: the host passed nothing on.
  assert.deepEqual(await page.evaluate(() => (window as any).calls), []);
  assert.deepEqual(await page.evaluate(() => (window as any).opened), [`${link}/v/1.pdf`]);
});

test("in a browser, a card that cannot reach the server says so instead of sitting still", async (t) => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch {
    return t.skip("no browser here");
  }
  const { send, tool, base } = await start(t);
  const link = `${base}/d/${await send(booking())}`;
  const first = await tool("try_answers", { link });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  // Neither way works: the frame blocks the server, and the host refuses to pass the call on.
  await page.route("**/mcp/reader", (route: any) => route.abort());
  await page.setContent(`<iframe id="app" style="width:700px;height:900px"></iframe><script>
    const frame = document.getElementById("app");
    window.addEventListener("message", (event) => {
      const m = event.data; if (!m || m.jsonrpc !== "2.0") return;
      const say = (rest) => frame.contentWindow.postMessage({ jsonrpc: "2.0", id: m.id, ...rest }, "*");
      if (m.method === "ui/initialize") say({ result: { hostContext: { theme: "light" } } });
      else if (m.method === "ui/notifications/initialized") frame.contentWindow.postMessage({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: window.first }, "*");
      else if (m.method === "tools/call") say({ error: { code: -32000, message: "Tool calls from this app are not allowed." } });
    });
  </script>`);
  await page.evaluate(({ first, html }: { first: unknown; html: string }) => {
    (window as any).first = first;
    (document.getElementById("app") as HTMLIFrameElement).srcdoc = html;
  }, { first, html: AGREEMENT_HTML });
  const app = page.frameLocator("#app");
  await app.locator('input[name="on.album"]').check();
  await app.getByText("Tool calls from this app are not allowed. Try again, or open the page.").waitFor();
  assert.equal(await app.getByRole("button", { name: "Open the page instead" }).count(), 1);
});

test("the assistant's notes in the card read as lines at every width, numbered or not", async (t) => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch {
    return t.skip("no browser here");
  }
  const { send, tool, base } = await start(t);
  const id = await send(booking());
  const left = await tool("leave_notes", { link: `${base}/d/${id}`, notes: [{ at: "cancel", flag: "attention", note: "Inside 90 days of the wedding the deposit is gone the moment you sign, which is $1,140 here." }, { at: "album", note: "The album adds $750 and a cover question you would answer next." }] });
  const view = left.structuredContent.view;
  // A note that comes without its number (an older host, the front page's sample) must still lay out the same.
  delete view.notes.at.album[0].n;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const width of [360, 640, 900, 1200]) {
    const page = await browser.newPage({ viewport: { width: width + 40, height: 900 } });
    await page.setContent(`<iframe id="app" style="width:${width}px;height:1400px;border:0"></iframe><script>
      const frame = document.getElementById("app");
      window.addEventListener("message", (event) => {
        const m = event.data; if (!m || m.jsonrpc !== "2.0") return;
        if (m.method === "ui/initialize") frame.contentWindow.postMessage({ jsonrpc: "2.0", id: m.id, result: { hostContext: { theme: "light" } } }, "*");
        else if (m.method === "ui/notifications/initialized") frame.contentWindow.postMessage({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: window.first }, "*");
        else if (m.id !== undefined) frame.contentWindow.postMessage({ jsonrpc: "2.0", id: m.id, result: {} }, "*");
      });
    </script>`);
    await page.evaluate(({ first, html }: { first: unknown; html: string }) => {
      (window as any).first = { structuredContent: { view: first } };
      (document.getElementById("app") as HTMLIFrameElement).srcdoc = html;
    }, { first: view, html: AGREEMENT_HTML });
    const app = page.frameLocator("#app");
    await app.locator(".note .body").first().waitFor();
    const widths = await app.locator(".note .body").evaluateAll((nodes: Element[]) => nodes.map((node) => node.getBoundingClientRect().width));
    assert.equal(widths.length, 2);
    for (const one of widths) assert.ok(one >= 150, `at ${width}px a note is only ${Math.round(one)}px wide`);
    assert.equal(await app.locator(".note .pin.margin").count(), 2);
    await page.close();
  }
});

test("the homepage contract stays local, with a paid receipt and a separate change decision on mobile and desktop", async (t) => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch {
    return t.skip("no browser here");
  }
  const { base, mailer } = await start(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const width of [390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(4500);
    const issues: string[] = [];
    page.on("pageerror", (e: Error) => issues.push(e.message));
    page.on("request", (req: any) => {
      if (req.method() !== "GET" || (req.url().startsWith("http") && !req.url().startsWith(base + "/"))) issues.push(req.url());
    });
    page.on("console", (msg: any) => { if (msg.type() === "error") issues.push(msg.text()); });
    await page.goto(base);
    const card = page.frameLocator("#inline iframe");
    for (const [name, title] of [["Photography", "Wedding photography"], ["Web design", "Website proposal"], ["Home repair", "Backyard fence replacement"]] as const) {
      await page.getByRole("button", { name, exact: true }).click();
      await card.getByText(title, { exact: false }).first().waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name);
    }
    await card.getByText("Matching gate", { exact: false }).first().click();
    await card.getByText("$4,950.00").first().waitFor();
    if (width === 390) {
      await card.getByRole("button", { name: "Sign here" }).click();
      const sign = card.getByRole("button", { name:"Sign", exact:true });
      await sign.click({timeout:9000});
      await card.getByText("✓ Paid").waitFor();
      await page.getByRole("button", {name:"See Dale’s update"}).click();
    } else {
      await page.getByRole("button", { name: "View change order" }).click();
    }
    await card.getByText("✓ Paid").waitFor();
    await card.getByText("$1,237.50").waitFor();
    await card.getByRole("button", { name: "Initial change" }).click();
    await card.getByText(/Waiting for Dale/).waitFor();
    await card.getByText(/Change approved/).waitFor();
    const own = page.getByRole("link", { name: "Create your own" });
    await own.waitFor();
    assert.equal(await own.getAttribute("href"), "/business/build");
    await card.getByText("$5,450.00").first().waitFor();
    await card.getByText("$4,212.50").first().waitFor();
    await card.getByRole("button", { name: "View original" }).click();
    await card.getByText(/Signed original/).waitFor();
    await card.getByText("$4,950.00").first().waitFor();
    await page.getByRole("button", { name: "Start over" }).click();
    assert.ok(await own.isHidden());
    await card.getByText("Matching gate", { exact: false }).first().waitFor();
    await page.getByRole("button", { name: "View change order" }).click();
    await card.getByRole("button", { name: "Keep original" }).click();
    await card.getByText(/Original terms kept/).waitFor();
    await own.waitFor();
    for (const path of ["/contractors", "/photographers", "/agencies", "/pdf", "/developers", "/ai", "/pricing"]) {
      await page.goto(base + path);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), path + " must fit the viewport");
    }
    assert.deepEqual(issues, []);
    await page.close();
  }
  assert.equal(mailer.sent.length, 0);
});

test("visitors can reach examples and compare plans from the desktop and phone menus", async (t) => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch {
    return t.skip("no browser here");
  }
  const { base } = await start(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const width of [360, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    await page.goto(base);
    const header = page.locator("header");
    const pricing = header.getByRole("link", { name: "Pricing", exact: true });
    assert.ok(await pricing.isVisible(), "pricing is discoverable even with the menu closed");
    if (width === 360) {
      await header.locator("details.phoneMenu > summary").click();
    } else {
      const product = header.locator("summary:visible").filter({ hasText: /^\s*Product\s*$/ });
      await product.press("Enter");
      const ai = header.locator('a[href="/ai"]:visible');
      await ai.focus();
      await page.keyboard.press("Escape");
      assert.ok(await ai.isHidden());
      assert.ok(await product.evaluate((node: Element) => node === document.activeElement));
      await header.locator("summary:visible").filter({ hasText: /^\s*Examples\s*$/ }).click();
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "open menu fits the viewport");
    await header.locator('a[href="/agencies"]:visible').click();
    await page.waitForURL(base + "/agencies");
    await page.locator("footer").getByRole("link", { name: "Interactive demo" }).click();
    await page.frameLocator("#inline iframe").getByText("Website proposal", { exact: false }).first().waitFor();
    assert.equal(page.url(), base + "/agencies#try");
    await pricing.click();
    await page.waitForURL(base + "/pricing");
    const plans = page.locator("main .plan");
    for (const name of ["Free", "Solo", "Business"]) {
      await plans.getByRole("heading", { name, exact: true }).waitFor();
    }
    for (const path of ["/developers", "/guides", "/trust", "/pricing"]) {
      assert.ok(await page.locator(`footer nav a[href="${path}"]`).count(), path + " is linked from the footer");
    }
    await page.getByRole("link", { name: "Try a sample contract" }).click();
    await page.frameLocator("#inline iframe").getByText("Backyard fence replacement", { exact: false }).first().waitFor();
    await page.goto(base + "/pricing");
    await page.goto(base + "/#agents");
    await page.waitForURL(base + "/developers");
    await page.close();
  }
});

test("the client requests a wider gate and signs Dale’s revised terms on the same link", async (t) => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch {
    return t.skip("no browser here");
  }
  const { base, mailer } = await start(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const width of [390, 1366]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: "reduce" });
    const writes: string[] = [];
    page.on("request", (req: any) => { if (req.method() !== "GET") writes.push(req.url()); });
    page.setDefaultTimeout(4500);
    await page.goto(base);
    await page.getByRole("button", { name: "Preview contract" }).click();
    const card = page.frameLocator("#inline iframe");
    await card.getByText(/Client view · Erin McLeod/).waitFor();
    if (width === 1366) {
      await card.getByRole("button", { name: "Sign here" }).click();
      await card.getByRole("button", { name: "Change my answers" }).click();
    }
    await page.getByRole("button", { name: "Compare quotes" }).click();
    await page.getByText(/mower needs 42 inches/).waitFor();
    await page.getByRole("button", { name: "Request a 48-inch gate" }).click();
    await card.getByText(/Waiting for Dale/).waitFor();
    assert.ok(await page.locator('[data-do="show-change"]').isDisabled());
    await card.getByText("Matching gate · 48 inches").waitFor();
    assert.ok(await page.locator('[data-do="show-change"]').isEnabled());
    await card.getByText(/Dale.*\+\$100/).waitFor();
    await card.getByText("$5,050.00").first().waitFor();
    await card.getByText("$1,262.50").waitFor();
    await card.getByText("Pressure-treated pine", { exact: false }).click();
    await card.getByText("$3,650.00").first().waitFor();
    assert.ok(await card.getByLabel("Matching gate · 48 inches").isChecked());
    await card.getByText("Western red cedar", { exact: false }).click();
    await card.getByText("$5,050.00").first().waitFor();
    if (width === 390) {
      await card.getByRole("button", { name: "Sign here" }).click();
      await card.getByText("Dec 11, 2026", { exact: true }).waitFor();
      await card.getByRole("button", { name: "Sign", exact: true }).click({ timeout: 9000 });
      await card.getByText("✓ Paid").waitFor();
      await card.getByText("$1,262.50").waitFor();
      await page.getByRole("button", { name: "See Dale’s update" }).click();
      await card.getByRole("button", { name: "Initial change" }).click();
      await card.getByText(/Change approved/).waitFor();
      await card.getByText("$5,550.00").first().waitFor();
      await card.getByText("$4,287.50").waitFor();
      await card.getByText("$1,262.50").waitFor();
      await card.getByRole("button", { name: "View original" }).click();
      await card.getByText("$5,050.00").first().waitFor();
      await card.getByText("Matching gate · 48 inches").waitFor();
      await page.getByRole("button", { name: "Start over" }).click();
      await card.getByText("Matching gate · 36 inches").waitFor();
    }
    assert.deepEqual(writes, []);
    await page.close();
  }
  assert.equal(mailer.sent.length, 0);
});

test("a failed sample offers a retry that restores the same preview without reloading the page", async (t) => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch {
    return t.skip("no browser here");
  }
  const { base } = await start(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 668 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(3000);
  await page.route("**/tour/example", (route: any) => route.fulfill({ status: 503, body: "Unavailable" }), { times: 1 });
  await page.goto(base);
  await page.getByRole("button", { name: "Preview contract" }).click();
  const notice = page.getByRole("status");
  await notice.getByText(/Loading sample/).waitFor();
  const retry = notice.getByRole("button", { name: "Try again" });
  await retry.waitFor({ timeout: 8000 });
  assert.ok(await notice.getByRole("link", { name: "View sample PDF" }).isVisible());
  await retry.click();
  const card = page.frameLocator("#inline iframe");
  await card.getByText("Matching gate · 36 inches").waitFor();
  assert.ok(await retry.isHidden());
  await card.getByRole("button", { name: "Request a 48-inch gate" }).click();
  await card.getByText("Matching gate · 48 inches").waitFor();
  assert.ok(await card.locator("body").evaluate((body: HTMLElement) => body.scrollWidth <= body.clientWidth + 1));
  await page.getByRole("button", { name: "Hide contract" }).click();
  assert.ok(await notice.isHidden());
});
