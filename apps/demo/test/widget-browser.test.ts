import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { fileSealKey, mailCodeSender, memoryMailer, SigningService, SqliteStore } from "@yesdoc/core";
import { createApp } from "../src/app.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { memoryProposals } from "../src/proposals.ts";
import { PREVIEW_HTML } from "../src/preview-view.ts";

// The iframe runs the shipped resource. Only the host transport is simulated.
// Every draft, revision, price and review comes from the local YesDoc MCP endpoint.
async function widget(t: TestContext, native = false, compact = false) {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch (error) {
    if (process.env.PLAYWRIGHT_MODULE) throw error;
    return t.skip("no browser here");
  }
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-widget-"));
  const store = new SqliteStore(":memory:");
  const server = createServer();
  t.after(() => {
    server.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const publicUrl = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const now = () => new Date("2026-12-13T18:00:00Z");
  const mailer = memoryMailer();
  const from = "Office <office@example.test>";
  const service = new SigningService({ store, now, sealKey: fileSealKey({ dir }), sender: mailCodeSender(mailer, { from }) });
  const connectorKey = "a-secret-just-for-this-local-test";
  const proposals = memoryProposals();
  server.on("request", createApp({ service, store, demo: false, docs: memoryDocIndex(), businessKey: "a-local-business-key", connectorKey, publicUrl, now, links: { mailer, from }, proposals }));
  let id = 0;
  const call = async (name: string, args: object) => {
    const response = await fetch(publicUrl + "/mcp", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + connectorKey },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } }),
    });
    const rpc = await response.json() as any;
    assert.equal(rpc.error, undefined);
    return rpc.result;
  };
  const initial = await call("start_draft", {
    fields: { title: "Backyard fence", from: { name: "West End Fence" }, to: { name: "Barb McLeod" }, currency: "CAD", signers: [{ id: "barb", name: "Barb McLeod", email: "barb@example.test" }] },
    moves: [
      { op: "add_part", part: { kind: "text", id: "scope", text: "Remove the old fence." } },
      { op: "add_part", part: { kind: "lines", id: "work", items: [
        { id: "cedar", text: "Red cedar", qty: 80, unit: "ft", unitCents: 5750 },
        { id: "gate", text: "Gate", qty: 1, qtyRange: { min: 1, max: 3 }, unitCents: 35000 },
        { id: "stain", text: "Staining", kind: "optional", qty: 1, unitCents: 48000 },
      ] } },
      { op: "add_part", part: { kind: "schedule", id: "pay", steps: [
        { id: "deposit", text: "Deposit", percent: 2500, due: { afterSigning: 0 } },
        { id: "balance", text: "Balance", rest: true, due: { afterSigning: 14 } },
      ] } },
    ],
  });
  assert.equal(initial.structuredContent?.ready, true, initial.content[0].text);
  const draftId = initial.structuredContent.draftId;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  const errors: string[] = [];
  page.on("pageerror", (error: Error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const calls: any[] = [];
  const host: { override?: (name: string, args: any) => any } = {};
  await page.exposeFunction("tool", (name: string, args: object) => {
    calls.push({ name, args });
    return host.override ? host.override(name, args) : call(name, args);
  });
  await page.route("**/*", (route: any) => route.abort());
  await page.setContent('<iframe sandbox="allow-scripts allow-same-origin" style="width:306px;height:1000px"></iframe>');
  await page.evaluate(({ html, initial, native }: any) => {
    const frame = document.querySelector("iframe")!;
    const post = (data: object) => frame.contentWindow!.postMessage({ jsonrpc: "2.0", ...data }, "*");
    (window as any).deliver = (params: any) => post({ method: "ui/notifications/tool-result", params });
    (window as any).messages = [];
    (window as any).heights = [];
    window.addEventListener("message", async ({ data: m }) => {
      if (m.method === "ui/initialize") post({ id: m.id, result: { hostContext: { theme: native ? "dark" : "light" }, hostCapabilities: { message: { text: {} }, updateModelContext: { text: {} } } } });
      else if (m.method === "ui/notifications/initialized") (window as any).deliver(initial);
      else if (m.method === "tools/call") post({ id: m.id, result: await (window as any).tool(m.params.name, m.params.arguments) });
      else if (m.method === "ui/notifications/size-changed") (window as any).heights.push(m.params.height);
      else if (m.id) {
        (window as any).messages.push(m);
        post({ id: m.id, result: {} });
      }
    });
    frame.srcdoc = native ? html.replace("<head>", "<head><script>window.openai={callTool:(name,args)=>parent.tool(name,args)}</script>") : html;
  }, { html: PREVIEW_HTML, initial, native });
  const app = page.frameLocator("iframe");
  const button = (name: string | RegExp) => app.getByRole("button", { name, exact: typeof name === "string" });
  const total = (price: string) => app.locator(".total").filter({ hasText: price }).waitFor();
  const read = async () => (await call("read_draft", { draftId })).structuredContent;
  const fits = async () => assert.ok(await app.locator("body").evaluate((body: HTMLElement) => body.scrollWidth <= body.clientWidth));
  const deliver = (data: object) => page.evaluate((data: object) => (window as any).deliver(data), data);
  await button("View latest draft").waitFor();
  if (!compact) {
    await button("View latest draft").click();
    await total("$4,950.00");
    assert.deepEqual(calls.splice(0), [{ name: "read_draft", args: { draftId } }]);
  }
  return { page, app, button, total, fits, calls, read, call, host, draftId, initial, deliver, mailer, proposals };
}

test("in chat the sender can stage price and scope together, try the client's options and prepare exactly the saved draft", async t => {
  const card = await widget(t);
  if (!card) return;
  const { app, button, total, fits, calls, read, mailer, proposals, deliver, initial } = card;
  await fits();
  await button("Edit Red cedar").click();
  const price = app.getByLabel(/Unit price/);
  await price.fill("60.005");
  await button("Apply").click();
  await app.getByRole("alert").filter({ hasText: /decimal/ }).waitFor();
  assert.equal(calls.length, 0);
  await price.fill("60");
  await fits();
  await button("Apply").click();
  await total("$5,150.00");
  await app.getByText("$1,287.50", { exact: true }).first().waitFor();
  assert.match(await app.locator("del").allTextContents().then((s: string[]) => s.join(" ")), /4,950\.00/);
  assert.equal((await read()).totalCents, 495000);
  await button(/Edit Remove the old/).click();
  const wording = "Remove and haul away the old fence. <img src=x onerror=alert(1)>";
  await app.getByLabel("Wording").fill(wording);
  await deliver(initial);
  await button("Apply").click();
  await button(/Edit Remove and haul/).waitFor();
  assert.equal(await app.locator("img").count(), 0);
  await button("Client preview").click();
  await app.getByRole("checkbox", { name: /Staining/ }).check();
  await total("$5,630.00");
  await app.getByText("$1,407.50", { exact: true }).first().waitFor();
  await fits();
  assert.equal(await button(/Sign|Send|Save changes/).count(), 0);
  assert.equal((await read()).totalCents, 495000);
  await button("Edit draft").click();
  await total("$5,150.00");
  await button("Save changes").click();
  await app.getByText(/Changes saved/).waitFor();
  await deliver(initial);
  await total("$5,150.00");
  const saved = await read();
  assert.equal(saved.rev, initial.structuredContent.rev + 1);
  assert.equal(saved.totalCents, 515000);
  assert.equal(saved.document.parts[0].text, wording);
  assert.equal(saved.triedOnThePage, undefined);
  assert.deepEqual(calls.filter(c => c.name === "edit_draft").map(c => c.args.moves), [[
    { op: "set", id: "cedar", fields: { unitCents: 6000 } },
    { op: "set", id: "scope", fields: { text: wording } },
  ]]);
  await button("Prepare for review").click();
  await button("Review and send").waitFor();
  assert.equal(await button(/Edit Red cedar|Prepare for review/).count(), 0);
  assert.equal(calls.at(-1).args.rev, saved.rev);
  const final = await read();
  assert.equal((await proposals.get(final.proposalId))?.input.parts[0]?.kind, "text");
  await deliver(initial);
  await button("Review and send").waitFor();
  assert.equal(mailer.sent.length, 0);
  assert.equal(calls.some(c => c.name === "send_document"), false);
});

test("native host replays, a lost save receipt and concurrent edits cannot overwrite a newer quote", async t => {
  const card = await widget(t, true);
  if (!card) return;
  const { page, app, button, read, call, host, draftId, initial, total, fits } = card;
  await button("Edit Gate").click();
  const qty = app.getByLabel("Starting qty");
  await qty.fill("4");
  await button("Apply").click();
  await app.getByText(/Enter a quantity from 1 to 3/).waitFor();
  await qty.fill("2");
  const price = app.getByLabel(/Unit price/);
  await price.fill("400");
  await app.locator("body").evaluate((_: HTMLElement, data: any) => {
    (window as any).openai.toolOutput = data;
    window.dispatchEvent(new Event("openai:set_globals"));
  }, initial.structuredContent);
  assert.equal(await price.inputValue(), "400");
  await price.press("Enter");
  await total("$5,400.00");
  await fits();
  const save = button("Save changes");
  // An older receipt and one from a different draft are not proof of a save.
  for (const reply of [initial, { structuredContent: { ...initial.structuredContent, draftId: "someone-else" } }]) {
    host.override = () => reply;
    await save.click();
    await app.getByText(/Couldn’t confirm the save/).waitFor();
    assert.equal(await button("Reload latest").count(), 1);
    await total("$5,400.00");
    assert.equal((await read()).rev, 1);
  }
  // The host loses the reply *after* the write. Retrying cannot double-apply it.
  host.override = async (name, args) => { await call(name, args); return { isError: true }; };
  await save.click();
  await app.getByText(/Couldn’t confirm the save/).waitFor();
  delete host.override;
  await save.click();
  await app.getByText(/changed elsewhere/).waitFor();
  await button("Discard and reload").click();
  await app.getByText(/Latest draft loaded/).waitFor();
  assert.equal((await read()).rev, 2);
  await total("$5,400.00");
  await button("Edit title").click();
  await app.getByLabel("Title").fill("My local wording");
  await call("edit_draft", { draftId, rev: 2, moves: [{ op: "set_doc", fields: { title: "Newer from chat" } }] });
  await button("Apply").click();
  await button("Discard and reload").waitFor();
  assert.equal(await app.getByLabel("Title").inputValue(), "My local wording");
  await button("Discard and reload").click();
  await app.getByText("Newer from chat", { exact: true }).waitFor();
  assert.equal(await page.locator("iframe").count(), 1);
  assert.equal((await read()).rev, 3);
});

test("a compact card stays small across revisions and opens the latest saved agreement from an older turn", async t => {
  const card = await widget(t, true, true);
  if (!card) return;
  const { app, page, button, call, draftId, deliver, initial, calls, fits, host } = card;
  const heights = () => page.evaluate(() => (window as any).heights as number[]);
  assert.equal(await button("Edit title").count(), 0);
  assert.equal(calls.length, 0);
  const latest = await call("edit_draft", { draftId, rev: 1, moves: [
    { op: "set_doc", fields: { title: "Revised agreement" } },
    { op: "set", id: "scope", fields: { text: "New terms. ".repeat(500) } },
  ] });
  // The compact card can receive a new result, then a replay of the original.
  await deliver(latest);
  await app.getByText(/Version 2/).waitFor();
  await deliver(initial);
  await fits();
  assert.deepEqual(await heights(), [156]);
  await call("edit_draft", { draftId, rev: 2, moves: [{ op: "set_doc", fields: { title: "Another revision" } }] });
  host.override = () => ({ isError: true });
  await button("View latest draft").click();
  await app.getByText(/Couldn’t load the latest draft/).waitFor();
  assert.ok(await button("Open draft").isVisible());
  assert.equal(await button("Prepare for review").count(), 0);
  delete host.override;
  await button("View latest draft").click();
  await app.getByText("Another revision", { exact: true }).waitFor();
  const root = app.locator("#root");
  assert.ok(await root.evaluate((n: HTMLElement) => n.clientHeight === 520 && n.scrollHeight > n.clientHeight));
  await root.evaluate((n: HTMLElement) => { n.scrollTop = n.scrollHeight; });
  assert.ok(await button("Collapse").evaluate((b: HTMLElement) => b.getBoundingClientRect().top >= 0));
  await root.evaluate((n: HTMLElement) => { n.scrollTop = 0; });
  await button("Edit title").click();
  await app.getByLabel("Title").fill("My unsaved title");
  await button("Apply").click();
  await button("Collapse").click();
  await button("Resume").click();
  await app.getByText("My unsaved title", { exact: true }).first().waitFor();
  await button("Discard").click();
  await button("Collapse").click();
  await app.getByText(/Version 3/).waitFor();
  assert.equal(await root.evaluate((n: HTMLElement) => n.clientHeight), 156);
  assert.deepEqual(calls.map(c => c.name), ["read_draft", "read_draft", "preview_draft"]);
});

test("the in-chat draft leaves questions to the conversation, even when the host supports messages", async t => {
  const card = await widget(t);
  if (!card) return;
  const { page, button, calls, fits } = card;
  await fits();
  assert.equal(await button(/Ask my assistant|Ask in chat/i).count(), 0);
  assert.ok(await button("Prepare for review").isVisible());
  assert.equal(await page.evaluate(() => (window as any).messages.some((m: any) => m.method === "ui/message")), false);
  assert.equal(calls.length, 0);
});

test("trial choices revert on a failed calculation and clearing staged edits restores the actual draft", async t => {
  const card = await widget(t);
  if (!card) return;
  const { app, button, total, calls, host, read, fits } = card;
  await button("Edit title").click();
  await app.getByLabel("Title").fill("Cedar fence with options");
  await button("Apply").click();
  await app.getByText("Cedar fence with options", { exact: true }).first().waitFor();
  await button("Edit Red cedar").click();
  await app.getByLabel(/Unit price/).fill("0");
  await button("Apply").click();
  await total("$350.00");
  await button("Client preview").click();
  const qty = app.getByRole("spinbutton", { name: /Quantity for Gate/ });
  await qty.fill("4");
  await qty.press("Enter");
  await app.getByText(/total hasn’t changed/).waitFor();
  await qty.fill("2");
  await qty.press("Enter");
  await total("$700.00");
  await button("Reset").click();
  await total("$350.00");
  host.override = () => ({ isError: true });
  const stain = app.getByRole("checkbox", { name: /Staining/ });
  await stain.click();
  await app.getByText(/Couldn’t update/).waitFor();
  assert.equal(await stain.isChecked(), false);
  await total("$350.00");
  await fits();
  delete host.override;
  await button("Back to draft").click();
  await button("Discard").click();
  await total("$4,950.00");
  assert.equal(await app.locator("del").count(), 0);
  assert.equal((await read()).rev, 1);
  assert.ok(calls.every(c => c.name === "preview_draft"));
});
