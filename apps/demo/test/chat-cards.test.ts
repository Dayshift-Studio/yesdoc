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

// The cards for sending, listing and reminding, from the tool call to the press.
async function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-cards-"));
  const store = new SqliteStore(":memory:");
  const server = createServer();
  t.after(() => { server.close(); store.close(); rmSync(dir, { recursive: true, force: true }); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const publicUrl = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  let at = new Date();
  const now = () => at;
  const mailer = memoryMailer();
  const from = "Office <office@example.test>";
  const service = new SigningService({ store, now, sealKey: fileSealKey({ dir }), sender: mailCodeSender(mailer, { from }) });
  const connectorKey = "a-secret-just-for-this-local-test";
  server.on("request", createApp({ service, store, demo: false, docs: memoryDocIndex(), businessKey: "a-local-business-key", connectorKey, publicUrl, now, links: { mailer, from }, proposals: memoryProposals() }));
  let id = 0;
  const rpc = async (method: string, params: object = {}) => {
    const response = await fetch(publicUrl + "/mcp", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + connectorKey },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    });
    const reply = await response.json() as any;
    assert.equal(reply.error, undefined);
    return reply.result;
  };
  const call = (name: string, args: object = {}) => rpc("tools/call", { name, arguments: args });
  const propose = async (title: string, cents = 420000) => {
    const got = await call("propose_document", { document: {
      yesdoc: 1, title, date: "2026-12-13", from: { name: "Half Light Photo" }, to: { name: "Sam Okafor" }, currency: "CAD",
      signers: [{ id: "sam", name: "Sam Okafor", email: "sam@example.test" }],
      parts: [{ kind: "lines", id: "work", items: [{ id: "day", text: "Photography", qty: 1, unitCents: cents }] }],
    } });
    assert.ok(!got.isError, got.content[0].text);
    return got;
  };
  const send = async (title: string) => {
    const proposal = (await propose(title)).structuredContent;
    const sent = await call("send_document", { proposalId: proposal.proposalId, to: ["sam@example.test"], totalCents: 420000 });
    assert.ok(!sent.isError, sent.content[0].text);
    return sent;
  };
  return { rpc, call, propose, send, mailer, later: (hours: number) => { at = new Date(at.getTime() + hours * 3600_000); } };
}

/** The served card in a frame, with a stand-in chat that can open it beside the conversation. */
async function draw(t: TestContext, { rpc, call }: Awaited<ReturnType<typeof setup>>, tool: string, result: any) {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch (error) {
    if (process.env.PLAYWRIGHT_MODULE) throw error;
    return t.skip("no browser here");
  }
  const uri = (await rpc("tools/list")).tools.find((one: any) => one.name === tool)._meta.ui.resourceUri;
  const html = (await rpc("resources/read", { uri })).contents[0].text;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const errors: string[] = [], calls: string[] = [], said: any[] = [];
  page.on("pageerror", (error: Error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const host: { override?: (name: string, args: any) => any } = {};
  await page.exposeFunction("tool", async (name: string, args: object) => {
    calls.push(name);
    return (host.override && await host.override(name, args)) ?? call(name, args);
  });
  await page.exposeFunction("said", (method: string, params: any) => { said.push([method, params]); });
  await page.setContent('<iframe sandbox="allow-scripts allow-same-origin" style="width:360px;height:900px"></iframe>');
  await page.evaluate(({ html, result }: any) => {
    const w = window as any, frame = document.querySelector("iframe")!;
    const post = (data: object) => frame.contentWindow!.postMessage({ jsonrpc: "2.0", ...data }, "*");
    window.addEventListener("message", async ({ data: m }) => {
      if (m.method === "ui/initialize") post({ id: m.id, result: { hostContext: { displayMode: "inline", availableDisplayModes: ["inline", "fullscreen"] }, hostCapabilities: { message: { text: {} }, updateModelContext: { text: {} } } } });
      else if (m.method === "ui/notifications/initialized") post({ method: "ui/notifications/tool-result", params: result });
      else if (m.method === "tools/call") post({ id: m.id, result: await w.tool(m.params.name, m.params.arguments) });
      else if (m.method === "ui/request-display-mode") {
        w.mode = m.params.mode;
        post({ id: m.id, result: { mode: m.params.mode } });
      } else if (m.id) { await w.said(m.method, m.params); post({ id: m.id, result: {} }); }
    });
    frame.srcdoc = html;
  }, { html, result });
  const app = page.frameLocator("iframe");
  return { page, app, calls, said, host, button: (name: string | RegExp) => app.getByRole("button", { name }) };
}

test("the pass and what Send confirms travel to the card only, and one proposal can be drawn again", async t => {
  const { call, propose } = await setup(t);
  const proposed = await propose("Wedding day coverage");
  const id = proposed.structuredContent.proposalId;
  const send = proposed._meta["yesdoc/send"];
  assert.deepEqual([send.proposalId, send.to, send.totalCents], [id, [{ name: "Sam Okafor", email: "sam@example.test" }], 420000]);
  assert.ok(!JSON.stringify([proposed.structuredContent, proposed.content]).includes(send.pass));
  const again = await call("show_proposal", { proposalId: id });
  assert.equal(again.structuredContent.sent, false);
  assert.equal(again.structuredContent.preview.title, "Wedding day coverage");
  assert.equal(again._meta["yesdoc/send"].proposalId, id);
  assert.equal((await call("show_proposal", { proposalId: "nope" })).isError, true);
  // The total the person saw is part of what they approved.
  const args = { proposalId: id, pass: send.pass, confirmed: true, to: ["sam@example.test"], cc: [], senderEmail: "" };
  assert.equal((await call("card_send_form", args)).isError, true);
  assert.equal((await call("card_send_form", { ...args, totalCents: 1 })).isError, true);
  assert.equal((await call("card_form_status", { proposalId: id })).structuredContent.sent, false);
});

test("a person sends an agreement from the card, and pressing again never sends twice", async t => {
  const kit = await setup(t);
  const card = await draw(t, kit, "propose_document", await kit.propose("Wedding day coverage"));
  if (!card) return;
  await card.button("Review and send").click();
  await card.app.getByText("sam@example.test").waitFor();
  assert.equal(kit.mailer.sent.length, 0);
  // The answer is lost after the email went: the card checks instead of sending again.
  card.host.override = async (name, args) => {
    if (name !== "card_send_form") return;
    await kit.call(name, args);
    return { isError: true, content: [] };
  };
  await card.button("Send to Sam Okafor").click();
  await card.button("Check").click();
  await card.button("Open the agreement").waitFor();
  await card.app.getByText("Sent", { exact: true }).waitFor();
  assert.deepEqual(card.calls, ["card_send_form", "card_form_status"]);
  assert.equal(kit.mailer.sent.length, 1);
});

test("a card drawn again in an old chat says what became of its proposal", async t => {
  const kit = await setup(t);
  kit.later(-1);
  const old = await kit.propose("Wedding day coverage");
  const { proposalId } = old.structuredContent;
  assert.ok(!(await kit.call("send_document", { proposalId, to: ["sam@example.test"], totalCents: 420000 })).isError);
  const card = await draw(t, kit, "propose_document", old);
  if (!card) return;
  await card.app.getByText("Sent", { exact: true }).waitFor();
  assert.equal(await card.button("Review and send").count(), 0);
  assert.deepEqual(card.calls, ["card_form_status"]);
  assert.equal(kit.mailer.sent.length, 1);
});

test("a reminder goes only to a waiting signer, on a yes, for the version read, once a day", async t => {
  const { call, send, mailer, later } = await setup(t);
  const { documentId } = (await send("Wedding day coverage")).structuredContent;
  assert.equal(mailer.sent.length, 1);
  const remind = (args: object = {}) => call("send_reminder", { documentId, revision: 1, confirmed: true, ...args });
  assert.equal((await remind()).structuredContent.code, "too_soon");
  later(25);
  assert.equal((await remind({ confirmed: false })).structuredContent.code, "unconfirmed");
  assert.equal((await remind({ revision: 2 })).structuredContent.code, "changed");
  assert.equal(mailer.sent.length, 1);
  assert.equal((await remind()).structuredContent.reminded, true);
  assert.equal(mailer.sent.length, 2);
  assert.match(mailer.sent[1]!.subject, /^Reminder: /);
  assert.equal(mailer.sent[1]!.to, "sam@example.test");
  assert.equal((await remind()).structuredContent.code, "too_soon");
  assert.equal(mailer.sent.length, 2);
});

test("the list shows what is out, reminds on the second press and picks one up in the chat", async t => {
  const kit = await setup(t);
  for (const title of ["One", "Two", "Three", "Four", "Five", "Six", "Seven"]) await kit.send(title);
  kit.later(25);
  const card = await draw(t, kit, "list_documents", await kit.call("list_documents"));
  if (!card) return;
  const rows = card.app.locator(".desk-rows li");
  await rows.first().waitFor();
  assert.equal(await rows.count(), 5);
  assert.ok(await card.app.locator("body").evaluate((n: HTMLElement) => n.scrollWidth <= n.clientWidth));
  const sent = kit.mailer.sent.length;
  await card.button("Remind Sam Okafor about Seven").click();
  assert.equal(kit.mailer.sent.length, sent);
  await card.button("Email Sam Okafor?").click();
  await card.button("Reminded").waitFor();
  assert.equal(kit.mailer.sent.length, sent + 1);
  await card.button("Show all 7").click();
  await rows.nth(6).waitFor();
  assert.equal(await card.page.evaluate(() => (window as any).mode), "fullscreen");
  await rows.nth(6).locator(".desk-row").click();
  for (let i = 0; i < 40 && card.said.length < 2; i++) await card.page.waitForTimeout(50);
  assert.deepEqual(card.said.map(([method]) => method), ["ui/update-model-context", "ui/message"]);
});

test("an edit that can't be right is refused, so nothing the person sees disappears from the draft", async t => {
  const { call } = await setup(t);
  const { draftId, rev } = (await call("start_draft", {
    fields: { title: "Deck repair", from: { name: "Half Light Photo" }, to: { name: "Sam Okafor" }, currency: "CAD" },
    moves: [{ op: "add_part", part: { kind: "lines", id: "work", items: [{ id: "boards", text: "Boards", qty: 1, unitCents: 1000 }] } }],
  })).structuredContent;
  const edit = (...moves: object[]) => call("edit_draft", { draftId, rev, moves });
  for (const [moves, at] of [
    [{ op: "set", id: "boards", fields: { unitCents: "$55" } }, /unitCents/],
    [{ op: "set", id: "boards", fields: { qty: 1.5 } }, /qty/],
    [{ op: "set_doc", fields: { currency: "dollars" } }, /currency/],
    [{ op: "set_doc", fields: { tax: { bps: 1497.5 } } }, /bpsHundredths/],
    [{ op: "add_part", part: { kind: "image", id: "photo" } }, /kind/],
  ] as const) {
    const refused = await edit(moves);
    assert.equal(refused.isError, true, JSON.stringify(moves));
    assert.match(refused.content[0].text, at);
  }
  const now = (await call("read_draft", { draftId })).structuredContent;
  assert.equal(now.rev, rev);
  assert.equal(now.document.parts[0].items[0].unitCents, 1000);
  // Something still missing is fine: a draft is built in stages. So is taking a line out on purpose.
  assert.ok(!(await edit({ op: "add_part", part: { kind: "term", id: "term" } })).isError);
});
