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
import { homeExamples, sampleForSelf } from "../src/home-examples.ts";
import { PREVIEW_HTML } from "../src/preview-view.ts";

// The iframe runs the shipped resource. Only the host transport is simulated.
// Every draft, revision, price and review comes from the local YesDoc MCP endpoint.
async function widget(t: TestContext, native = false, compact = false, fixture: boolean | "quote" = false) {
  const listing = fixture === true;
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
  async function openListing() {
    const { sampleForm } = await import("../../../packages/core/test/form-fixture.ts");
    const { pdf } = await service.upload(await sampleForm());
    const layout = { roles: [{ id: "owner" }], places: [
      { signer: "owner", kind: "signature", page: 2, x: 50, y: 520, w: 220, h: 26 },
      { signer: "owner", kind: "date", page: 2, x: 300, y: 520, w: 120, h: 22 },
      { signer: "owner", kind: "initials", page: 1, x: 389, y: 40, w: 38, h: 18 },
    ] };
    const saved = await call("save_template", { pdf, name: "Listing agreement", layout });
    assert.ok(!saved.isError, saved.content[0].text);
    const found = await call("list_templates", { query: "Listing" });
    return call("upload_form", { template: found.structuredContent.templates[0].name });
  }
  const initial = fixture === "quote"
    ? await call("check_document", { document: sampleForSelf("photo", "2026-12-13") })
    : listing ? await openListing() : await call("start_draft", {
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
  if (!fixture) assert.equal(initial.structuredContent?.ready, true, initial.content[0].text);
  const draftId = initial.structuredContent.draftId;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  page.on("pageerror", (error: Error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const calls: any[] = [];
  const host: { override?: (name: string, args: any) => any } = {};
  await page.exposeFunction("tool", (name: string, args: object) => {
    calls.push({ name, args });
    return host.override ? host.override(name, args) : call(name, args);
  });
  await page.route("**/*", (route: any) => listing && route.request().url().startsWith(publicUrl + "/") ? route.continue() : route.abort());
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
    frame.srcdoc = native ? html.replace("<head>", "<head><script>window.openai={widgetState:parent.savedState,setWidgetState:value=>parent.savedState=value,callTool:(name,args)=>parent.tool(name,args)}</script>") : html;
  }, { html: PREVIEW_HTML, initial, native });
  const app = page.frameLocator("iframe");
  const button = (name: string | RegExp) => app.getByRole("button", { name, exact: typeof name === "string" });
  const total = (price: string) => app.locator(".total").filter({ hasText: price }).waitFor();
  const read = async () => (await call("read_draft", { draftId })).structuredContent;
  const fits = async () => assert.ok(await app.locator("body").evaluate((body: HTMLElement) => body.scrollWidth <= body.clientWidth));
  const deliver = (data: object) => page.evaluate((data: object) => (window as any).deliver(data), data);
  await button(fixture === "quote" ? "Try options" : listing ? "View original" : "View latest draft").waitFor();
  if (!compact && !fixture) {
    await button("View latest draft").click();
    await total("$4,950.00");
    assert.deepEqual(calls.splice(0), [{ name: "read_draft", args: { draftId } }]);
  }
  return { page, app, button, total, fits, calls, read, call, host, draftId, initial, deliver, mailer, proposals, service };
}

test("draft controls include their visible labels and keep keyboard focus after cancel and apply", async t => {
  const c = await widget(t);
  if (!c) return;
  const { button, app, total, calls } = c;
  const title = app.locator("h1 .touch");
  await title.press("Enter");
  await app.getByLabel("Title").press("Escape");
  assert.ok(await title.evaluate((el: HTMLElement) => el === document.activeElement));
  assert.ok(await button(/Edit title.*Backyard fence/).isVisible());
  const main = app.getByRole("main");
  const optional = main.getByRole("button", { name: /Edit Staining.*Optional.*excluded.*480/ });
  assert.match(await optional.textContent(), /Staining\s+Optional .*excluded\s+\$480/);
  assert.ok(await main.locator(".actions").evaluate((el: HTMLElement) => {
    const style = getComputedStyle(el);
    return style.borderBottomRightRadius === getComputedStyle(el.parentElement!).borderBottomRightRadius;
  }));
  const line = button(/Edit Red cedar.*4,600/);
  await line.press("Enter");
  const price = app.getByLabel(/Unit price/);
  await price.fill("60");
  await price.press("Enter");
  await total("$5,150.00");
  const edited = button(/Edit Red cedar.*4,800/);
  assert.ok(await edited.evaluate((el: HTMLElement) => el === document.activeElement));
  assert.match(await edited.getAttribute("aria-description"), /Previously .*4,600/);
  assert.deepEqual(calls.map(item => item.name), ["preview_draft"]);
});

test("in chat the sender can stage price and scope together, try the client's options and prepare exactly the saved draft", async t => {
  const card = await widget(t);
  if (!card) return;
  const { app, button, total, fits, calls, read, mailer, proposals, deliver, initial } = card;
  await fits();
  await button(/^Edit Red cedar(?:,|$)/).click();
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
  const prepare = button("Prepare for review");
  const root = app.locator("#root");
  // The chat scrolls, never the card: everything it draws is in its own height.
  assert.ok(await root.evaluate((n: HTMLElement) => n.scrollHeight <= n.clientHeight + 1));
  const gap = await prepare.evaluate((b: HTMLElement) => b.closest("#root")!.getBoundingClientRect().bottom - b.getBoundingClientRect().bottom);
  assert.ok(gap >= 12 && gap < 24, `prepare button inset: ${gap}`);
  await prepare.click();
  await button("Review and send").waitFor();
  assert.equal(await button(/Edit Red cedar|Prepare for review/).count(), 0);
  assert.equal(calls.find(c => c.name === "propose_document").args.rev, saved.rev);
  const final = await read();
  assert.equal((await proposals.get(final.proposalId))?.input.parts[0]?.kind, "text");
  await deliver(initial);
  await button("Review and send").click();
  await app.getByText("barb@example.test").waitFor();
  assert.equal(calls.filter(c => c.name === "card_form_status").length, 2);
  assert.equal(mailer.sent.length, 0);
  assert.equal(calls.some(c => c.name === "send_document"), false);
});

test("the compact draft keeps its amount during loading and review never grows a progress row", async t => {
  const w = await widget(t, false, true);
  if (!w) return;
  const { app, button, host, call, mailer } = w;
  const root = app.locator("#root");
  for (const [action, pending] of [["View latest draft", /Loading/], ["Prepare for review", /Preparing/]] as const) {
    const height = () => root.evaluate((e: HTMLElement) => e.getBoundingClientRect().height);
    const before = await height();
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    host.override = async (name, args) => { await gate; return call(name, args); };
    try {
      await button(action).click();
      await app.getByText(pending).first().waitFor();
      assert.equal(await height(), before);
      assert.match(await root.innerText(), /\$4,950\.00/);
    } finally { resume(); }
    await button(action === "View latest draft" ? "Prepare for review" : "Review and send").waitFor();
  }
  assert.equal(mailer.sent.length, 0);
});

test("native host replays, a lost save receipt and concurrent edits cannot overwrite a newer quote", async t => {
  const card = await widget(t, true);
  if (!card) return;
  const { page, app, button, read, call, host, draftId, initial, total, fits } = card;
  await button(/^Edit Gate(?:,|$)/).click();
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
  await button(/^Edit title(?:,|$)/).click();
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

test("a newer revision in an open draft preserves its height and scroll, including a host replay", async t => {
  const card = await widget(t);
  if (!card) return;
  const { app, page, call, draftId, deliver, initial } = card;
  const root = app.locator("#root");
  // Shorter than the card, as beside a chat.
  await page.evaluate(() => { document.querySelector("iframe")!.style.height = "300px"; });
  const offset = await root.evaluate(() => { document.documentElement.scrollTop = 80; return document.documentElement.scrollTop; });
  assert.ok(offset > 0);
  const latest = await call("edit_draft", { draftId, rev: 1, moves: [{ op: "set_doc", fields: { title: "Revised agreement" } }] });
  await deliver(latest);
  await app.getByText("Revised agreement", { exact: true }).first().waitFor();
  const height = await root.evaluate((n: HTMLElement) => n.offsetHeight);
  await deliver(initial);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await root.evaluate(() => document.documentElement.scrollTop), offset);
  assert.ok(await root.evaluate((n: HTMLElement) => !n.classList.contains("compact")));
  assert.equal(await root.evaluate((n: HTMLElement) => n.offsetHeight), height);
});

test("a compact card stays small across revisions and opens the latest saved agreement from an older turn", async t => {
  const card = await widget(t, true, true);
  if (!card) return;
  const { app, page, button, call, draftId, deliver, initial, calls, fits, host } = card;
  const heights = () => page.evaluate(() => (window as any).heights as number[]);
  assert.equal(await button(/^Edit title(?:,|$)/).count(), 0);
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
  assert.ok(await root.evaluate((n: HTMLElement) => n.clientHeight > 520 && n.scrollHeight <= n.clientHeight + 1));
  await button(/^Edit title(?:,|$)/).click();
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
  await button(/^Edit title(?:,|$)/).click();
  await app.getByLabel("Title").fill("Cedar fence with options");
  await button("Apply").click();
  await app.getByText("Cedar fence with options", { exact: true }).first().waitFor();
  await button(/^Edit Red cedar(?:,|$)/).click();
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

const listingArgs = {
  template: "Listing agreement",
  document: {
    yesdoc: 1, title: "Listing agreement", date: "2026-12-13", currency: "CAD",
    from: { name: "Northfield Realty", email: "tom@example.com" }, to: { name: "Erin McLeod" },
    signers: [{ id: "owner", name: "Erin McLeod", email: "erin@example.com" }],
    parts: [{ kind: "text", id: "term", text: "List 40 Sample Avenue through March 31, 2027. Commission is 7% on the first $100,000 and 3% on the balance." }],
  },
  fills: [{ kind: "text", page: 2, x: 50, y: 300, w: 300, h: 22, text: "40 Sample Avenue" }],
};

test("saved PDF in chat: open, inspect, correct the signer, review, send once and check status", async t => {
  const w = await widget(t, false, false, true);
  if (!w) return;
  const { app, page, call, deliver, button, mailer, fits, calls, proposals } = w;
  await app.locator(".thumb canvas").waitFor();
  await fits();
  await button("View original").click();
  await button("Next page").click();
  await app.locator(".viewer canvas").waitFor();
  await button("Done").click();
  const draft = await call("propose_document", listingArgs);
  assert.ok(!draft.isError, draft.content[0].text);
  const id = draft.structuredContent.proposalId;
  const pass = draft._meta["yesdoc/formPass"];
  assert.ok(pass && !JSON.stringify(draft.structuredContent).includes(pass));
  const send = { proposalId: id, pass, to: ["erin@example.com"], confirmed: true, cc: [], senderEmail: "tom@example.com" };
  for (const change of [{ confirmed: false }, { senderEmail: "" }, { pass: "bad" }, { cc: ["someone@example.com"] }, { to: ["other@example.com"] }])
    assert.ok((await call("card_send_form", { ...send, ...change })).isError);
  await deliver(draft);
  await button("Review draft").waitFor();
  await fits();
  await button("Enlarge PDF").waitFor();
  assert.equal(await app.locator(".thumb .paper").getAttribute("aria-hidden"), "true");
  assert.equal(await button("Enlarge PDF").innerText(), "", "field labels are separate from the preview button");
  await button("View PDF").click();
  await button("Signature").click();
  await app.locator(".viewer canvas").waitFor();
  assert.equal(await app.locator(".viewer .entries text").textContent(), "40 Sample Avenue");
  assert.match(await app.locator(".viewer .place").first().innerText(), /Signature/);
  await button("Done").click();
  await button(/Erin McLeod/).click();
  await app.locator("input").fill("owner@example.com");
  await button("Save addresses").click();
  await button(/owner@example.com/).waitFor();
  assert.equal((await proposals.get(id))?.status, "dismissed");
  assert.ok((await call("card_send_form", send)).isError);
  await deliver(draft); // Replaying old globals cannot restore the earlier address.
  await button("Review draft").click();
  await app.locator(".crop canvas").waitFor();
  await button("Inspect page 2").waitFor();
  assert.equal(await app.locator(".crop .paper").getAttribute("aria-hidden"), "true");
  assert.equal(await button("Inspect page 2").innerText(), "");
  assert.match(await app.locator(".inside").innerText(), /owner@example.com[\s\S]*tom@example.com[\s\S]*\$100,000/);
  await fits();
  assert.equal(mailer.sent.length, 0);
  await page.locator("iframe").evaluate((node: HTMLIFrameElement) => node.style.width = "680px");
  await button("Send for signature").click();
  await button("Check status").waitFor();
  assert.equal(calls.filter(c => c.name === "card_send_form").length, 1);
  const args = calls.find(c => c.name === "card_send_form").args;
  assert.equal(mailer.sent.filter(m => m.to === "owner@example.com").length, 1);
  assert.equal(mailer.sent.some(m => m.to === "erin@example.com"), false);
  const replay = (await call("card_send_form", args)).structuredContent;
  assert.equal(replay.alreadySent, true);
  assert.equal(replay.mailed, true);
  assert.equal((await call("card_form_status", { proposalId: args.proposalId })).structuredContent.mailed, true);
  assert.equal(mailer.sent.filter(m => m.to === "owner@example.com").length, 1);
  // Slow reads keep progress inside the existing action. Neither starting
  // the check nor receiving the same status should nudge the chat scroll.
  await page.evaluate(() => { (window as any).heights.length = 0; });
  w.host.override = async (name, args) => {
    await new Promise(resolve => setTimeout(resolve, 120));
    return call(name, args);
  };
  await button("Check status").click();
  await app.getByText(/Awaiting signature/).waitFor();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
  assert.deepEqual(await page.evaluate(() => (window as any).heights), []);
  delete w.host.override;
  const docId = (await proposals.get(args.proposalId))!.sentDocId!;
  const frozen = await w.service.freeze(docId, 1);
  const { challengeId } = await w.service.requestCode(docId, frozen.n, "owner");
  assert.equal(mailer.sent.at(-1)!.to, "owner@example.com");
  const code = /^\s{4}(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
  await w.service.sign(docId, { challengeId, code, typedName: "Erin McLeod", mark: [[[10, 10], [200, 120], [400, 40]]], agree: true });
  const { verifyPdf } = await import("@yesdoc/verify");
  assert.equal((await verifyPdf(await w.service.sealedPdf(docId))).status, "intact");
  await button("Check status").click();
  await app.locator(".banner > p").filter({ hasText: /^Signed$/ }).waitFor();
  const clean = await call("upload_form", { template: listingArgs.template });
  assert.doesNotMatch(JSON.stringify(clean.structuredContent), /owner@example|erin@example|Erin McLeod/);
  assert.equal(clean.structuredContent.preview.form.fills, undefined);
});

test("an old PDF receipt follows the signing order without crediting the next person early", async t => {
  const w = await widget(t, true, false, true);
  if (!w) return;
  const { app, button, call, deliver, service, mailer, fits } = w;
  const [owner] = listingArgs.document.signers;
  const other = { id: "other", name: "Jordan Kim", email: "jordan@example.com" };
  const roles = [{ id: "owner", order: 1 }, { id: "other", order: 2 }];
  const places = roles.map(({ id }, index) => ({ signer: id, kind: "signature", page: 2, x: 50, y: 520 - index * 50, w: 220, h: 26 }));
  const template = listingArgs.template;
  const edit = await call("edit_template", { template, layout: { roles, places } });
  assert.ok(!edit.isError);
  const result = await call("propose_document", { ...listingArgs, document: { ...listingArgs.document, signers: [owner, other] } });
  const { proposalId } = result.structuredContent;
  const sent = await call("send_document", { proposalId, totalCents: 0, to: [owner!.email, other.email] });
  const id = sent.structuredContent.documentId;
  assert.deepEqual(mailer.sent.map(m => m.to), [owner!.email]);
  await deliver(result);
  await app.getByText("Sent to Erin McLeod").waitFor();
  assert.doesNotMatch(await app.locator(".inside").innerText(), /Waiting for Erin McLeod, Jordan Kim/);
  const frozen = await service.freeze(id, 1);
  for (const signer of [owner!, other]) {
    const { challengeId } = await service.requestCode(id, frozen.n, signer.id);
    const code = /^\s{4}(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
    await service.sign(id, { challengeId, code, typedName: signer.name, mark: [[[10,10],[200,120],[400,40]]], agree: true });
    await button("Check status").click();
    if (signer === owner) {
      await app.getByText("Waiting for Jordan Kim", { exact: true }).waitFor();
      assert.match(await app.locator(".inside").innerText(), /1 of 2 signed/);
    } else {
      await app.locator(".banner > p").filter({ hasText: /^Signed$/ }).waitFor();
      assert.match(await app.locator(".inside").innerText(), /2 of 2 signed/);
      assert.doesNotMatch(await app.locator(".inside").innerText(), /Waiting for/);
    }
    assert.doesNotMatch(await app.locator(".inside").innerText(), /Sent to Erin/);
    assert.equal(await button("Send for signature").count(), 0);
    await fits();
  }
});

test("PDF native host: no private metadata falls back, a lost send reply never retries automatically", async t => {
  const w = await widget(t, true, false, true);
  if (!w) return;
  const { app, button, call, deliver, calls, host, mailer, page } = w;
  const draft = await call("propose_document", listingArgs);
  await deliver({ structuredContent: draft.structuredContent });
  await button("Review draft").click();
  await button("Review in YesDoc").waitFor();
  assert.equal(await button("Send for signature").count(), 0);
  await deliver(draft);
  await app.locator(".crop canvas").waitFor();
  host.override = async (name, args) => {
    const actual = await call(name, args);
    return name === "card_send_form" ? {} : actual;
  };
  await button("Send for signature").click();
  await app.getByText("Send unconfirmed").waitFor();
  assert.deepEqual(await page.evaluate(() => (window as any).savedState), { sentProposal: draft.structuredContent.proposalId });
  await page.locator("iframe").evaluate((frame: HTMLIFrameElement) => { frame.srcdoc = frame.srcdoc; });
  await button("View original").waitFor();
  await deliver(draft);
  await app.getByText(/Awaiting signature/).waitFor();
  assert.match(await app.locator(".inside").innerText(), /Sent to Erin McLeod/);
  assert.equal(calls.filter(c => c.name === "card_send_form").length, 1);
  assert.equal(mailer.sent.filter(m => m.to === "erin@example.com").length, 1);
});

test("an old PDF card recovers a send from another chat without relying on device state", async t => {
  const w = await widget(t, false, false, true);
  if (!w) return;
  const { app, button, call, deliver, calls, mailer, host } = w;
  const draft = await call("propose_document", listingArgs);
  const proposalId = draft.structuredContent.proposalId;
  const sent = await call("send_document", { proposalId, to: ["erin@example.com"], totalCents: 0 });
  assert.ok(!sent.isError, sent.content[0].text);
  assert.equal(calls.length, 0); // no status traffic on the saved, reusable original
  await deliver(draft);
  await app.getByText("Sent to Erin McLeod").waitFor();
  await deliver(draft);
  assert.equal(await button("Review draft").count(), 0);
  host.override = () => ({ isError: true });
  await button("Check status").click();
  await app.getByText(/last known status/).waitFor();
  assert.equal(await button("Send for signature").count(), 0);
  assert.deepEqual(calls.map(c => c.name), ["card_form_status", "card_form_status"]);
  assert.equal(mailer.sent.filter(m => m.to === "erin@example.com").length, 1);
});

test("a PDF checks a proposal again on review and can recover from a wrong status without resending", async t => {
  const w = await widget(t, true, false, true);
  if (!w) return;
  const { app, button, call, deliver, calls, mailer, host } = w;
  const draft = await call("propose_document", listingArgs);
  await deliver(draft);
  await button("Review draft").waitFor();
  host.override = () => ({ structuredContent: { proposalId: "other", status: "waiting", sent: false } });
  await button("Review draft").click();
  await button("Check status").waitFor();
  assert.equal(await button("Send for signature").count(), 0);
  delete host.override;
  await button("Check status").click();
  await button("Review draft").waitFor();
  const proposalId = draft.structuredContent.proposalId;
  const sent = await call("send_document", { proposalId, to: ["erin@example.com"], totalCents: 0 });
  assert.ok(!sent.isError, sent.content[0].text);
  await button("Review draft").click();
  await app.getByText("Sent to Erin McLeod").waitFor();
  assert.equal(await button("Send for signature").count(), 0);
  assert.equal(calls.every(c => c.name === "card_form_status"), true);
  assert.equal(mailer.sent.filter(m => m.to === "erin@example.com").length, 1);
});

test("long PDF in chat keeps the original clean, brands the right sender and detects changed layouts", async t => {
  const w = await widget(t, true, false, true);
  if (!w) return;
  const { app, button, call, deliver, fits, mailer, service } = w;
  const { degrees, PDFDocument } = await import("pdf-lib");
  const file = await PDFDocument.create();
  for (let page = 1; page <= 11; page++) file.addPage([612, 792]).drawText("Residential purchase agreement, page " + page);
  file.getPage(8).setRotation(degrees(90));
  const source = await file.save();
  const { pdf } = await service.upload(source);
  const template = "Purchase contract";
  const layout = {
    roles: [{ id: "buyer", order: 1 }, { id: "seller", order: 2 }],
    places: [
      { signer: "buyer", kind: "signature", page: 9, x: 72, y: 381, w: 225, h: 32 },
      { signer: "seller", kind: "signature", page: 9, x: 314, y: 381, w: 232, h: 32 },
      ...Array.from({ length: 8 }, (_, i) => [
        { signer: "buyer", kind: "initials", page: i + 1, x: 211, y: 21, w: 35, h: 11 },
        { signer: "seller", kind: "initials", page: i + 1, x: 347, y: 21, w: 39, h: 11 },
      ]).flat(),
    ],
  };
  const brand = await call("set_brand", { name: "Northfield Realty", ink: "#2e3d36", accent: "#5b7a8c", paper: "#f5f1ea", typeface: "serif" });
  assert.ok(!brand.isError, brand.content[0].text);
  const saved = await call("save_template", { name: template, folder: "Real estate", pdf, layout });
  assert.ok(!saved.isError, saved.content[0].text);
  const opened = await call("upload_form", { template });
  const { templateVersion, preview } = opened.structuredContent;
  assert.ok(templateVersion);
  assert.match(opened.content[0].text, /Use the saved layout with 18 fields/);
  assert.equal(preview.form.card.look.name, "Northfield Realty");
  await deliver(opened);
  await app.getByText("18 signing fields saved").waitFor();
  assert.match(await app.locator(".data").innerText(), /Signature on page 9 · Initials on pages 1–8/);
  await fits();
  await button("View original").click();
  const picker = app.getByLabel("PDF page");
  await picker.selectOption({ label: "9 / 11" });
  await button("Zoom in").click();
  await deliver(opened);
  await app.locator(".viewer canvas").waitFor();
  assert.equal(await picker.inputValue(), "9 / 11");
  const isLandscape = () => app.locator(".viewer canvas").evaluate((c: HTMLCanvasElement) => c.width > c.height);
  assert.ok(await isLandscape(), "view a saved original with its native rotation");
  assert.equal(await app.locator(".viewer .place").count(), 0);
  await fits();
  await button("Done").click();

  const document = { ...listingArgs.document, title: template, signers: [
    { id: "buyer", name: "Erin McLeod", email: "erin@example.com" },
    { id: "seller", name: "Alex Reed", email: "alex@example.com" },
  ] };
  const move = await call("edit_template", { template, folder: "Sales" });
  assert.ok(!move.isError, move.content[0].text);
  const args = { template, templateVersion, document };
  const draft = await call("propose_document", args);
  assert.ok(!draft.isError, draft.content[0].text);
  assert.equal(draft.structuredContent.preview.form.card.look.name, "Northfield Realty");
  const edit = await call("edit_template", { template, layout: { ...layout, places: layout.places.map((p, i) => i ? p : { ...p, y: 410 }) } });
  assert.ok(!edit.isError, edit.content[0].text);
  const stale = await call("propose_document", args);
  assert.equal(stale.isError, true);
  assert.equal(stale.structuredContent.code, "template_changed");
  await deliver(draft);
  await button("View PDF").click();
  await button("Signature").click();
  await app.locator(".viewer canvas").waitFor();
  assert.equal(await picker.inputValue(), "9 / 11");
  assert.ok(await isLandscape(), "a turned page reads upright under its fields");
  assert.equal(await app.locator(".viewer .place").count(), 2);
  await button("Done").click();
  await button(/18 signing fields/).click();
  await app.locator(".editor .page:not(.shut) canvas").waitFor();
  assert.match(await app.locator(".editor .page:not(.shut) .pagebar").innerText(), /Page 9/);
  await button("Back to draft").click();
  await button("Review draft").click();
  await app.locator(".crop canvas").waitFor();
  assert.match(await app.locator(".inside").innerText(), /erin@example.com.*Signing order 1[\s\S]*alex@example.com.*Signing order 2[\s\S]*Northfield Realty/);
  await fits();
  const other = await call("propose_document", { template, document: { ...document, from: { name: "East Realty" } } });
  assert.ok(!other.isError, other.content[0].text);
  assert.equal(other.structuredContent.preview.form.card.look, undefined);
  // A host that cannot load this PDF must never offer inline approval.
  await w.page.route(other.structuredContent.preview.form.pdfUrl, (route: any) => route.abort());
  await deliver(other);
  await app.locator("#root.fc:not(.branded)").waitFor();
  await app.getByText("PDF unavailable").waitFor();
  await button("Review draft").click();
  await button("Review in YesDoc").waitFor();
  assert.equal(await button("Send for signature").count(), 0);
  assert.deepEqual(Buffer.from(await service.formPdf(pdf)), Buffer.from(source));
  assert.equal(mailer.sent.length, 0);
});

test("a blocked PDF still needs the missing page before review can resume in chat", async t => {
  const w = await widget(t, false, false, true);
  if (!w) return;
  const { app, button, call, deliver, mailer, page, fits } = w;
  const proposal = await call("propose_document", listingArgs);
  let blocked = true;
  await page.route(proposal.structuredContent.preview.form.pdfUrl, (route: any) => blocked ? route.abort() : route.continue());
  await deliver(proposal);
  await app.getByText("PDF unavailable").waitFor();
  await button("Review draft").click();
  await button("Review in YesDoc").waitFor();
  assert.equal(await button("Send for signature").count(), 0);

  // Page two loads, but page one was never visible. Keep approval off.
  await button("View PDF").click();
  await button("Retry page").waitFor();
  blocked = false;
  await button("Next page").click();
  await app.locator(".viewer canvas").waitFor();
  await button("Done").click();
  assert.equal(await button("Send for signature").count(), 0);

  // Now page one really did load. Return to review, with a fresh crop.
  await button("View PDF").click();
  await app.locator(".viewer canvas").waitFor();
  await button("Close PDF").click();
  assert.equal(await button("Send for signature").count(), 1);
  await app.locator(".crop canvas").waitFor();
  assert.equal(await button("Send for signature").isEnabled(), true);
  await fits();
  assert.equal(mailer.sent.length, 0);
});

test("recovering after the PDF field editor was offline retains entries in the viewer and the review", async t => {
  const w = await widget(t, false, false, true);
  if (!w) return;
  const { app, button, call, deliver, mailer, page } = w;
  const proposal = await call("propose_document", listingArgs);
  let offline = true;
  await page.route(proposal.structuredContent.preview.form.pdfUrl, (route: any) => offline ? route.abort() : route.continue());
  await deliver(proposal);
  await app.getByText("PDF unavailable").waitFor();
  await button(/3 signing fields/).click();
  await app.locator(".editor .sheet.unavailable").nth(1).waitFor();
  // A failed image must not destroy the PDF entries used by the other views.
  assert.equal(await app.locator(".editor .entries text").count(), 1);
  offline = false;
  await button("Retry page 2").click();
  await app.locator(".editor .sheet canvas").waitFor();
  await button("Retry page 1").click();
  await app.locator(".editor .sheet canvas").nth(1).waitFor();
  await button("Back to draft").click();
  await button("View PDF").click();
  await button("Signature").click();
  await app.locator(".viewer canvas").waitFor();
  assert.equal(await app.locator(".viewer .entries text").textContent(), "40 Sample Avenue");
  await button("Done").click();
  await button("Review draft").click();
  await app.locator(".crop canvas").waitFor();
  assert.equal(await app.locator(".crop .entries text").textContent(), "40 Sample Avenue");
  assert.equal(await button("Send for signature").isEnabled(), true);
  assert.equal(mailer.sent.length, 0);
});

test("a direct upload stays compact through blocked PDF requests, retry and replay of an older chat", async t => {
  const w = await widget(t, true, false, true);
  if (!w) return;
  const { app, button, call, deliver, fits, page, service } = w;
  const { PDFDocument } = await import("pdf-lib");
  const file = await PDFDocument.create();
  for (let n = 0; n < 11; n++) {
    const sheet = file.addPage([612, 792]);
    sheet.drawText("Buyer initials __________", { x: 100, y: 24 });
  }
  const { pdf } = await service.upload(await file.save());
  const raw = await call("upload_form", { pdf });
  assert.ok(!raw.isError, raw.content[0].text);
  const { form } = raw.structuredContent.preview;
  assert.equal(form.card.uploaded, true);
  assert.ok(form.spots.length >= 11);
  let requests = 0;
  await page.route(form.pdfUrl, (route: any) => ++requests === 1 ? route.abort() : route.continue());
  const height = () => app.locator("body").evaluate((body: HTMLElement) => body.offsetHeight);
  await deliver(raw);
  await app.getByText("11 pages", { exact: true }).waitFor();
  assert.ok(await height() <= 100);
  assert.equal(await app.locator(".page,.blank,.place,canvas").count(), 0);
  assert.equal(requests, 0);
  await fits();

  await button("View original").click();
  await app.getByText("PDF unavailable").waitFor();
  assert.ok(await height() < 300);
  assert.equal(await app.locator(".place,.blank").count(), 0);
  await button("Retry page").click();
  await app.locator(".viewer canvas").waitFor();
  await app.getByLabel("PDF page").selectOption({ label: "11 / 11" });
  await app.locator(".viewer canvas").waitFor();
  assert.equal(await app.locator("canvas").count(), 1);
  const book = app.getByLabel("PDF page");
  const selected = await book.inputValue();
  await book.evaluate((_: Element, data: any) => {
    data.preview.form = Object.fromEntries(Object.entries(data.preview.form).reverse());
    (window as any).openai.toolOutput = data;
    window.dispatchEvent(new Event("openai:set_globals"));
  }, raw.structuredContent);
  assert.equal(await book.isVisible(), true);
  assert.equal(await book.inputValue(), selected);
  await button("Done").click();
  assert.ok(await height() <= 100);
  const old = structuredClone(raw);
  delete old.structuredContent.preview.form.card;
  old.structuredContent.preview.footer = "Old upload footer";
  await deliver(old);
  await app.getByText("Uploaded PDF").waitFor();
  assert.ok(await height() <= 100);
  assert.doesNotMatch(await app.locator("body").innerText(), /Old upload footer/);
  assert.equal(requests, 2);

  // A native host may replay a stored result without an MCP size handshake.
  const native = await page.context().browser().newPage();
  await native.setViewportSize({ width: 535, height: 900 });
  await native.evaluate((data: any) => {
    (window as any).openai = { theme: "dark", toolOutput: data, notifyIntrinsicHeight: (height: number) => { (window as any).reported = height; } };
  }, old.structuredContent);
  await native.setContent(PREVIEW_HTML);
  await native.getByText("Uploaded PDF").waitFor();
  const reported = await native.evaluate(() => (window as any).reported);
  assert.ok(reported > 0 && reported <= 100);
  // The chat can have a different theme from the browser underneath it.
  const surface = () => native.evaluate(() => getComputedStyle(document.querySelector("#root")!).backgroundColor);
  const dark = await surface();
  assert.equal(await native.evaluate(() => getComputedStyle(document.documentElement).colorScheme), "dark");
  await native.evaluate(() => {
    (window as any).openai.theme = "light";
    window.dispatchEvent(new CustomEvent("openai:set_globals", { detail: { globals: { theme: "light" } } }));
  });
  assert.notEqual(await surface(), dark);
  assert.equal(await native.evaluate(() => getComputedStyle(document.documentElement).colorScheme), "light");
  assert.equal(await native.evaluate(() => (window as any).reported), reported);
  await native.close();
});

test("the three website quotes can be tried in chat with the same totals and deposits, without a write", async t => {
  const w = await widget(t, true, true, "quote");
  if (!w) return;
  const { app, button, call, calls, deliver, fits, mailer } = w;
  const schema = (await call("get_schema", {})).structuredContent;
  assert.match(schema.workflows.firstQuote, /check_document.*Never save or send/);
  const money = (v: number) => v.toLocaleString("en-CA", { style: "currency", currency: "CAD" });
  const sample = homeExamples().cases;
  for (const item of sample) {
    const document = sampleForSelf(item.slug, "2026-12-13");
    const checked = await call("check_document", { document });
    assert.ok(checked._meta?.["yesdoc/options"], checked.content[0].text);
    assert.equal((await call("validate_document", { document }))._meta, undefined);
    await deliver(checked);
    await button("Try options").click();
    const packages = app.getByRole("radio");
    const extra = app.getByRole("checkbox");
    assert.ok(await packages.nth(1).isChecked());
    for (const [index, tier] of ["base", "plus"].entries()) {
      await packages.nth(index).check();
      for (const add of [false, true]) {
        await extra.setChecked(add);
        const variant = item.choices[tier + Number(add)]!;
        assert.equal(await app.locator(".total > span:last-child").innerText(), money(variant.amount));
        assert.equal(await app.locator(".lines").nth(1).locator("tr:first-child td:last-child").innerText(), money(variant.deposit));
        await fits();
      }
    }
    await button("Collapse").click();
    await deliver(checked);
    assert.equal(await app.locator(".card-amount strong").innerText(), money(item.choices.plus1!.amount));
    await button("Try options").click();
    assert.ok(await extra.isChecked());
    await deliver({ structuredContent: checked.structuredContent });
    await fits();
    assert.ok(await extra.isChecked(), "a replay without metadata keeps the same selections");
    const tag = app.locator(".try-line .tag");
    assert.ok((await tag.boundingBox()).height < 26, "the optional label fits on one line");
    assert.equal(await button("Review and send").count(), 0);
  }
  assert.deepEqual(calls, []);
  assert.equal(mailer.sent.length, 0);
});

test("another quote's prices, a quantity range or too many combinations fall back to a plain preview", async t => {
  const w = await widget(t, false, true, "quote");
  if (!w) return;
  const { app, button, call, deliver } = w;
  const document = sampleForSelf("fence", "2026-12-13")!;
  const priced = await call("check_document", { document });
  const other = await call("check_document", { document: { ...document, tax: { label: "GST", bps: 500 } } });
  await deliver({ ...priced, _meta: other._meta });
  await button("View details").click();
  assert.equal(await app.locator("input").count(), 0);
  await deliver(other);
  await button("Try options").click();
  await app.getByRole("checkbox").check();
  assert.equal(await app.locator(".total > span:last-child").innerText(), "$5,197.50");
  assert.equal(await app.locator(".lines").nth(1).locator("tr:first-child td:last-child").innerText(), "$1,299.38");
  const scope = document.parts.find(p => p.kind === "lines")!;
  scope.items[2]!.qtyRange = { min: 1, max: 3 };
  const variable = await call("check_document", { document });
  assert.ok(variable.structuredContent.preview);
  assert.equal(variable._meta, undefined);
  delete scope.items[2]!.qtyRange;
  for (const id of ["a", "b", "c"]) scope.items.push({ id, text: id, kind: "optional", qty: 1, unitCents: 500 });
  const many = await call("check_document", { document });
  assert.ok(many.structuredContent.preview);
  assert.equal(many._meta, undefined);
});

test("standalone checks and proposals share a compact card and only the matching sender's brand", async t => {
  const w = await widget(t, true, true);
  if (!w) return;
  const { page, read, call, mailer } = w;
  const document = { yesdoc: 1, date: "2026-12-13", ...(await read()).document };
  const check = await call("check_document", { document });
  assert.equal(check.structuredContent.ok, true, check.content[0].text);
  await page.setViewportSize({ width: 306, height: 750 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setContent(PREVIEW_HTML);
  const show = (result: any) => page.evaluate((data: any) => {
    (window as any).openai = { toolOutput: data.structuredContent, openExternal: (url: any) => (window as any).opened = url.href };
    window.dispatchEvent(new Event("openai:set_globals"));
  }, result);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const root = page.locator("#root");
  await show(check);
  assert.equal(await root.evaluate((n: HTMLElement) => n.clientHeight), 156);
  assert.equal(await root.locator(".card-amount strong").innerText(), "$4,950.00");
  assert.equal(await root.locator(".letter-art").count(), 1);
  assert.equal(await button("Review and send").count(), 0);
  assert.equal(await root.locator("table").first().isVisible(), false);
  await button("View details").click();
  assert.equal(await root.locator("tr.extra").first().isVisible(), true);
  assert.ok(await root.locator(".reader").evaluate((n: HTMLElement) => n.scrollHeight <= n.clientHeight + 1));
  await show(check);
  assert.equal(await root.locator("tr.extra").first().isVisible(), true);
  await button("Collapse").click();
  assert.equal(await button("View details").getAttribute("aria-expanded"), "false");
  const brand = await call("set_brand", { name: document.from.name, ink: "#2e3d36", accent: "#5b7a8c", paper: "#f5f1ea", typeface: "serif" });
  assert.ok(!brand.isError, brand.content[0].text);
  const branded = await call("check_document", { document });
  assert.equal(branded.structuredContent.preview.look.name, document.from.name);
  const other = await call("check_document", { document: { ...document, from: { name: "Example Painting" } } });
  assert.equal(other.structuredContent.preview.look, undefined);
  const proposal = await call("propose_document", { document });
  assert.equal(proposal.structuredContent.sent, false, proposal.content[0].text);
  await show(proposal);
  assert.equal(await root.locator(".custom").count(), 1);
  assert.match(await root.innerText(), /For review/);
  assert.doesNotMatch(await root.innerText(), /Not sent/); // a host without status metadata
  for (const width of [306, 720]) {
    await page.setViewportSize({ width, height: 750 });
    await page.emulateMedia({ colorScheme: width === 306 ? "light" : "dark" });
    await button("View details").click();
    assert.ok(await root.evaluate((n: HTMLElement) => n.scrollWidth <= n.clientWidth && n.scrollHeight <= n.clientHeight + 1));
    await button("Collapse").click();
  }
  await button("Review and send").click();
  assert.equal(mailer.sent.length, 0);
});
