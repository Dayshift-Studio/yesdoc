import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { PDFDocument } from "pdf-lib";
import { fileSealKey, mailCodeSender, memoryMailer, SigningService, SqliteStore } from "@yesdoc/core";
import { createApp } from "../src/app.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { memoryProposals } from "../src/proposals.ts";

// The cards for sending, listing and reminding, from the tool call to the press.
async function setup(t: TestContext, mcpSigning?: "page") {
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
  const docs = memoryDocIndex();
  server.on("request", createApp({ service, store, mcpSigning, demo: false, docs, businessKey: "a-local-business-key", connectorKey, publicUrl, now, links: { mailer, from }, proposals: memoryProposals() }));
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
  return { rpc, call, service, docs, propose, send, mailer, later: (hours: number) => { at = new Date(at.getTime() + hours * 3600_000); } };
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
    w.heights = [];
    // A posted message is async. Resolve only after the card has consumed it.
    const deliver = (message: any) => new Promise<void>(resolve => {
      const received = ({ data }: MessageEvent) => {
        if (data.id !== message.id || data.method !== message.method) return;
        frame.contentWindow!.removeEventListener("message", received);
        resolve();
      };
      frame.contentWindow!.addEventListener("message", received);
      post(message);
    });
    w.deliver = (data = result) => deliver({ method: "ui/notifications/tool-result", params: data });
    // A host can round-trip through another JSON encoder when restoring a chat.
    w.replay = () => w.deliver(JSON.parse(JSON.stringify(result, (_key, value) =>
      value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).reverse()) : value)));
    window.addEventListener("message", async ({ data: m }) => {
      if (m.method === "ui/initialize") post({ id: m.id, result: { hostContext: { displayMode: "inline", availableDisplayModes: ["inline", "fullscreen"] }, hostCapabilities: { message: { text: {} }, updateModelContext: { text: {} } } } });
      else if (m.method === "ui/notifications/initialized") w.deliver();
      else if (m.method === "ui/notifications/size-changed") w.heights.push(m.params.height);
      else if (m.method === "tools/call") {
        await deliver({ id: m.id, result: await w.tool(m.params.name, m.params.arguments) });
        w.lastReply = m.params.name;
      }
      else if (m.method === "ui/request-display-mode") {
        w.mode = m.params.mode;
        post({ id: m.id, result: { mode: m.params.mode } });
      } else if (m.id) { await w.said(m.method, m.params); w.lastAction = m.method; post({ id: m.id, result: {} }); }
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
  await card.page.evaluate(() => (window as any).replay());
  assert.equal(await card.button("Send to Sam Okafor").isVisible(), true);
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
  assert.deepEqual(card.calls, ["card_form_status", "card_form_status", "card_send_form", "card_form_status"]);
  assert.equal(kit.mailer.sent.length, 1);
});

test("an open proposal checks again before review and a failed refresh can’t turn a receipt back into a send", async t => {
  const kit = await setup(t);
  const old = await kit.propose("Wedding day coverage");
  const card = await draw(t, kit, "propose_document", old);
  if (!card) return;
  await card.button("Review and send").waitFor();
  const { proposalId } = old.structuredContent;
  assert.ok(!(await kit.call("send_document", { proposalId, to: ["sam@example.test"], totalCents: 420000 })).isError);
  await card.button("Review and send").click();
  await card.app.getByText("Sent", { exact: true }).waitFor();
  card.host.override = () => ({ isError: true });
  await card.button("Refresh").click();
  await card.app.getByText(/last known status/).waitFor();
  assert.equal(await card.button(/Review and send|Send to/).count(), 0);
  assert.deepEqual(card.calls, ["card_form_status", "card_form_status", "card_form_status"]);
  assert.equal(kit.mailer.sent.length, 1);
});

test("a delayed or mismatched status never approves a proposal and retry only reads", async t => {
  const kit = await setup(t);
  const proposal = await kit.propose("Wedding day coverage");
  const card = await draw(t, kit, "propose_document", proposal);
  if (!card) return;
  await card.button("Review and send").waitFor();
  card.host.override = () => ({ structuredContent: { proposalId: "different", sent: false, status: "waiting" } });
  await card.button("Review and send").click();
  await card.button("Check status").waitFor();
  assert.equal(await card.button("Send to Sam Okafor").count(), 0);
  assert.doesNotMatch(await card.app.locator("body").innerText(), /Not sent/);
  delete card.host.override;
  await card.button("Check status").click();
  await card.button("Review and send").waitFor();
  assert.equal(await card.button("Send to Sam Okafor").count(), 0);
  assert.equal(kit.mailer.sent.length, 0);
  assert.deepEqual(card.calls, ["card_form_status", "card_form_status", "card_form_status"]);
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

test("the sender can check a failed address in chat without giving it to the reader or sending a reminder", async t => {
  const kit = await setup(t);
  const { documentId, link } = (await kit.send("Wedding day coverage")).structuredContent;
  kit.later(25);
  await kit.docs.recordDelivery(documentId, { rev: 1, bounced: "sam", round: 0, at: Date.now() });
  const refused = await kit.call("send_reminder", { documentId, revision: 1, confirmed: true });
  assert.equal(refused.structuredContent.code, "delivery_failed");
  const list = (await kit.call("list_documents"))._meta["yesdoc/card"];
  assert.equal(list.rows[0].tone, "needs");
  assert.equal(list.rows[0].remind, undefined);
  const read = await kit.call("read_agreement", { link });
  assert.ok(read.structuredContent?.view);
  assert.doesNotMatch(JSON.stringify(read), /sam@example\.test|deliveryIssue|#delivery/);
  const result = await kit.call("get_document", { documentId });
  const card = await draw(t, kit, "get_document", result);
  if (!card) return;
  await card.app.locator(".delivery-issue").getByText(/sam@example\.test/).waitFor();
  await card.app.getByText("Email returned", { exact:true }).waitFor();
  assert.equal(await card.button(/client’s page/).count(), 0);
  assert.equal(await card.app.locator(".foot button:not(.plain)").innerText(), "Correct address");
  assert.ok(await card.app.locator("body").evaluate((b: HTMLElement) => b.scrollWidth <= b.clientWidth));
  await card.app.getByText("Agreement details").click();
  await card.app.getByText("Photography", { exact:true }).waitFor();
  await card.app.getByText("Agreement details").click();
  await card.button("Correct address").click();
  await card.page.waitForFunction(() => (window as any).lastAction === "ui/message");
  assert.deepEqual(card.said.map(([method]) => method), ["ui/update-model-context", "ui/message"]);
  assert.match(card.said[0][1].content[0].text, /Do not send anything/);
  assert.ok(card.said[0][1].content[0].text.includes(documentId));
  assert.doesNotMatch(JSON.stringify(card.said), /sam@example|https?:/);
  assert.deepEqual(card.calls, []);
  assert.equal(kit.mailer.sent.length, 1);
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
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  card.host.override = async name => { if (name === "send_reminder") await gate; };
  await card.button("Email Sam Okafor?").click();
  await card.button("Sending…").waitFor();
  assert.equal(await card.button("Coming up").isDisabled(), true);
  release();
  await card.button("Reminded").waitFor();
  assert.equal(kit.mailer.sent.length, sent + 1);
  await card.button("Show all 7").click();
  await rows.nth(6).waitFor();
  assert.equal(await card.page.evaluate(() => (window as any).mode), "fullscreen");
  await rows.nth(6).locator(".desk-row").click();
  for (let i = 0; i < 40 && card.said.length < 2; i++) await card.page.waitForTimeout(50);
  assert.deepEqual(card.said.map(([method]) => method), ["ui/update-model-context", "ui/message"]);
});

test("the send confirmation and receipt follow signing order, including ties, defaults and copy-only recipients", async t => {
  const kit = await setup(t, "page");
  const signers = [
    { id: "last", name: "Director", email: "office@example.test", order: 7 },
    { id: "one", name: "Photographer", email: "photo@example.test" },
    { id: "two", name: "Producer", email: "producer@example.test", order: 1 },
  ];
  const proposed = await kit.call("propose_document", { document: {
    yesdoc: 1, title: "Photo session", from: { name: "Example Studio" }, to: { name: "Example Client" },
    signers, cc: [{ email: "records@example.test" }], date: "2026-12-13", currency: "CAD",
    parts: [{ kind: "lines", id: "work", items: [{ id: "day", text: "Portraits", qty: 1, unitCents: 9000 }] }],
  } });
  assert.ok(!proposed.isError, proposed.content[0].text);
  const card = await draw(t, kit, "propose_document", proposed);
  if (!card) return;
  await card.button("Review and send").click();
  await card.app.getByText("records@example.test").waitFor();
  const panel = await card.app.locator(".send-panel").innerText();
  assert.match(panel, /Step 1 · Photographer[\s\S]*Step 1 · Producer[\s\S]*Step 2 · Director[\s\S]*Signed copy[\s\S]*records@example\.test/);
  assert.match(proposed.content[0].text, /photo@example\.test.*producer@example\.test.*then.*office@example\.test/);
  assert.equal(kit.mailer.sent.length, 0);
  await card.button("Send in order").click();
  await card.button("Open the agreement").waitFor();
  assert.match(await card.app.locator(".letter").innerText(), /Waiting for Photographer, Producer/);
  assert.deepEqual(kit.mailer.sent.map(m => m.to).sort(), ["photo@example.test", "producer@example.test"]);
  await card.button("Refresh").click();
  await card.app.getByText("Waiting for Photographer, Producer", { exact: true }).waitFor();
  assert.equal(kit.mailer.sent.length, 2);
});

test("an old proposal shows the current signing turn and drops its starting amount once choices are frozen", async t => {
  const kit = await setup(t);
  const signers = [
    { id: "one", name: "First signer", email: "first@example.test", order: 1 },
    { id: "two", name: "Second signer", email: "second@example.test", order: 2 },
  ];
  const old = await kit.call("propose_document", { document: {
    yesdoc: 1, title: "Hourly rental", from: { name: "Example Studio" }, to: { name: "Example Client" }, signers,
    date: "2026-12-13", currency: "CAD", parts: [{ kind: "lines", id: "work", items: [
      { id: "hours", text: "Studio", qty: 1, qtyRange: { min: 1, max: 2 }, unitCents: 9000 },
    ] }],
  } });
  const sent = await kit.call("send_document", { proposalId: old.structuredContent.proposalId, to: signers.map(s => s.email), totalCents: 9000 });
  assert.ok(!sent.isError, sent.content[0].text);
  const id = sent.structuredContent.documentId;
  const card = await draw(t, kit, "propose_document", old);
  if (!card) return;
  await card.app.getByText("Waiting for First signer", { exact: true }).waitFor();
  assert.match(await card.app.locator(".card-amount").innerText(), /90\.00/);
  const { n } = await kit.service.freeze(id, 1, { qty: { hours: 2 } });
  await card.button("Refresh").click();
  await card.app.locator(".card-amount").waitFor({ state: "detached" });
  const { challengeId } = await kit.service.requestCode(id, n, "one");
  const code = /\b\d{6}\b/.exec(kit.mailer.sent.at(-1)!.text)![0]!;
  await kit.service.sign(id, { challengeId, code, typedName: "First signer", mark: [[[10, 10], [200, 120]]], agree: true });
  await card.button("Refresh").click();
  await card.app.getByText("Waiting for Second signer", { exact: true }).waitFor();
  assert.match(await card.app.locator(".letter").innerText(), /1 of 2 signed/);
  assert.equal(await card.app.locator(".card-amount").count(), 0);
});

test("after a first signature, a hosted review and its assistant keep the agreed price through changes and old results", async t => {
  const kit = await setup(t, "page");
  const signers = [
    { id: "one", name: "First signer", email: "first@example.test", order: 1 },
    { id: "two", name: "Second signer", email: "second@example.test", order: 2 },
  ];
  const proposal = await kit.call("propose_document", { document: {
    yesdoc: 1, title: "Studio rental", from: { name: "Example Studio" }, to: { name: "Group" }, signers,
    date: "2026-12-13", currency: "CAD", parts: [{ kind: "lines", id: "work", items: [
      { id: "hours", text: "Studio", qty: 1, qtyRange: { min: 1, max: 3 }, unitCents: 9000 },
      { id: "kit", text: "Lighting", kind: "optional", qty: 1, unitCents: 2000 },
    ] }],
  } });
  const sent = await kit.call("send_document", { proposalId: proposal.structuredContent.proposalId, to: signers.map(s => s.email), totalCents: 9000 });
  assert.ok(!sent.isError, sent.content[0].text);
  const id = sent.structuredContent.documentId;
  const link = "/d/" + id;
  const old = await kit.call("read_agreement", { link });
  const card = await draw(t, kit, "read_agreement", old);
  if (!card) return;
  await card.app.getByRole("spinbutton").fill("8");
  assert.equal(await card.button("Continue to sign").isDisabled(), true);
  const { n } = await kit.service.freeze(id, 1, { qty: { hours: 2 }, on: { kit: true } });
  const { challengeId } = await kit.service.requestCode(id, n, "one");
  const code = /\b\d{6}\b/.exec(kit.mailer.sent.at(-1)!.text)![0]!;
  await kit.service.sign(id, { challengeId, code, typedName: "First signer", mark: [[[10, 10], [200, 120]]], agree: true });
  const locked = await kit.call("read_agreement", { link });
  const { agreement, view } = locked.structuredContent;
  assert.equal(view.sign, undefined);
  assert.equal(new URL(view.signUrl).search, "");
  assert.equal(agreement.signingProgress.totalCents, 20000);
  assert.equal(agreement.asItStarts.totalCents, 9000);
  assert.match(locked.content[0].text, /"totalCents": 20000/);
  assert.doesNotMatch(locked.content[0].text, /first@example.test|second@example.test/);
  for (const perspective of ["reader", "sender"]) {
    const attempted = await kit.call("try_answers", { link, perspective, answers: { qty: { hours: 3 }, on: { kit: false } } });
    assert.match(attempted.content[0].text, /fixed.*\$200.00/);
    assert.doesNotMatch(attempted.content[0].text, /With these answers/);
    if (perspective === "reader") assert.match(attempted.structuredContent.spoken.say, /fixed.*\$200.00/);
  }
  await card.page.evaluate((v: unknown) => (window as any).deliver(v), locked);
  await card.app.getByText("1 of 2 signed", { exact: true }).waitFor();
  // The host can replay the pre-signature result when the frame resizes.
  await card.page.evaluate(() => (window as any).deliver());
  await card.button("Continue to sign").click();
  await card.page.waitForFunction(() => (window as any).lastAction === "ui/open-link");
  assert.equal(card.said.find(([m]) => m === "ui/open-link")[1].url, view.signUrl);
  assert.equal(await card.app.locator("input").count(), 0);
  assert.match(await card.app.locator("body").innerText(), /2 × \$90\.00[\s\S]*Lighting[\s\S]*\$200\.00/);
  assert.ok(await card.button("Suggest a change").isEnabled());
  assert.deepEqual(card.calls, []);
  const second = await kit.service.requestCode(id, n, "two");
  const nextCode = /\b\d{6}\b/.exec(kit.mailer.sent.at(-1)!.text)![0]!;
  await kit.service.sign(id, { challengeId: second.challengeId, code: nextCode, typedName: "Second signer", mark: [[[12, 20], [100, 90]]], agree: true });
  const completed = await kit.call("read_agreement", { link });
  assert.equal(completed.structuredContent.agreement.signed.totalCents, 20000);
  assert.equal(completed.structuredContent.agreement.signingProgress, undefined);
  await card.page.evaluate((v: unknown) => (window as any).deliver(v), completed);
  await card.app.getByText("Signed", { exact: true }).first().waitFor();
  await card.page.evaluate((v: unknown) => (window as any).deliver(v), locked);
  await card.button("Download signed PDF").waitFor();
  assert.equal(await card.button("Continue to sign").count(), 0);
});

test("refreshing a changed reminder in chat asks again before emailing the next signer", async t => {
  const kit = await setup(t);
  const signers = [
    { id: "one", name: "First signer", email: "first@example.test", order: 1 },
    { id: "two", name: "Second signer", email: "second@example.test", order: 2 },
  ];
  const proposed = await kit.call("propose_document", { document: {
    yesdoc: 1, title: "Two signatures", from: { name: "Example Studio" }, to: { name: "Example Client" }, signers,
    date: "2026-12-13", currency: "CAD", parts: [{ kind: "text", id: "work", text: "A one-day session." }],
  } });
  const sent = await kit.call("send_document", { proposalId: proposed.structuredContent.proposalId, to: signers.map(s => s.email), totalCents: 0 });
  assert.ok(!sent.isError, sent.content[0].text);
  const id = sent.structuredContent.documentId;
  kit.later(25);
  const card = await draw(t, kit, "list_documents", await kit.call("list_documents"));
  if (!card) return;
  await card.button("Remind First signer about Two signatures").click();
  const { n } = await kit.service.freeze(id, 1);
  const { challengeId } = await kit.service.requestCode(id, n, "one");
  const code = /\b\d{6}\b/.exec(kit.mailer.sent.at(-1)!.text)![0]!;
  await kit.service.sign(id, { challengeId, code, typedName: "First signer", mark: [[[10, 10], [200, 120]]], agree: true });
  kit.later(25);
  const count = kit.mailer.sent.length;
  await card.button("Email First signer?").click();
  await card.app.getByText("Signers changed. Nothing sent.").waitFor();
  await card.button("Refresh list").click();
  await card.button("Remind Second signer about Two signatures").click();
  assert.equal(kit.mailer.sent.length, count);
  await card.button("Email Second signer?").click();
  await card.button("Reminded").waitFor();
  assert.deepEqual(kit.mailer.sent.slice(count).map(m => m.to), [signers[1]!.email]);
  assert.deepEqual(card.calls, ["send_reminder", "list_documents", "send_reminder"]);
});

test("a hosted agreement reports its first complete layout, including the signing handoff", async t => {
  const kit = await setup(t, "page");
  const { documentId } = (await kit.send("Photography")).structuredContent;
  const data = await kit.call("read_agreement", { link: "/d/" + documentId });
  const c = await draw(t, kit, "read_agreement", data);
  if (!c) return;
  await c.button("Continue to sign").waitFor();
  await c.page.waitForFunction(() => (window as any).heights.length > 0);
  const full = await c.app.locator("body").evaluate((el: HTMLElement) => Math.ceil(el.getBoundingClientRect().height));
  assert.deepEqual(await c.page.evaluate(() => (window as any).heights), [full]);
});

async function reviewWithChoice(t: TestContext, expiresAt?: string) {
  const kit = await setup(t, "page");
  const proposal = await kit.call("propose_document", { document: {
    yesdoc: 1, title: "Original shoot", expiresAt, date: "2026-12-13", from: { name: "Studio" }, to: { name: "Sam" }, currency: "CAD",
    signers: [{ id: "sam", name: "Sam", email: "sam@example.test" }],
    parts: [{ kind: "lines", id: "work", items: [
      { id: "day", text: "Photography", qty: 1, unitCents: 420000 },
      { id: "album", text: "Album", qty: 1, unitCents: 75000, kind: "optional" },
    ] }],
  } });
  const sent = await kit.call("send_document", { proposalId: proposal.structuredContent.proposalId, to: ["sam@example.test"], totalCents: 420000 });
  const data = await kit.call("read_agreement", { link: "/d/" + sent.structuredContent.documentId });
  const card = await draw(t, kit, "read_agreement", data);
  if (!card) return;
  await card.page.route("**/mcp/reader", (route: any) => route.abort());
  const album = card.app.locator('input[name="on.album"]');
  await album.waitFor();
  return { ...card, kit, album, data, id: sent.structuredContent.documentId };
}

test("hosted review recovers from a failed price refresh before handing off to sign", async t => {
  const c = await reviewWithChoice(t);
  if (!c) return;
  c.host.override = () => ({ isError: true, content: [{ type: "text", text: "Couldn’t update the total." }] });
  await c.album.press("Space");
  await c.page.waitForFunction(() => (window as any).lastReply === "try_answers");
  await c.app.locator("#root:not(.busy)").waitFor();
  assert.equal(await c.app.getByRole("alert").count(), 1);
  assert.equal(await c.album.isChecked(), false);
  assert.equal(await c.button("Continue to sign").isEnabled(), true);
  assert.ok(await c.album.evaluate((el: HTMLElement) => document.activeElement === el));
  c.host.override = undefined;
  await c.album.check();
  await c.app.getByText("$4,950.00", { exact: true }).first().waitFor();
  assert.equal(await c.app.getByRole("alert").count(), 0);
  await c.button("Continue to sign").click();
  await c.page.waitForFunction(() => (window as any).lastAction === "ui/open-link");
  assert.equal(new URL(c.said.find(([m]) => m === "ui/open-link")[1].url).searchParams.get("on.album"), "1");
});

test("a replay of the hosted review never resets a choice or an open change draft", async t => {
  const c = await reviewWithChoice(t);
  if (!c) return;
  await c.album.press("Space");
  await c.app.getByText("$4,950.00", { exact: true }).first().waitFor();
  assert.ok(await c.album.evaluate((el: HTMLElement) => document.activeElement === el));
  await c.button("Suggest a change").click();
  const field = c.app.locator("textarea");
  await field.fill("Can we move the session?");
  await c.page.evaluate(() => (window as any).deliver());
  await c.page.evaluate(() => (window as any).replay());
  assert.equal(await c.album.isChecked(), true);
  assert.equal(await field.inputValue(), "Can we move the session?");
  assert.ok(await field.evaluate((el: HTMLElement) => document.activeElement === el));
  assert.deepEqual(c.calls, ["try_answers"]);
});

test("the small speech bubble asks in this chat, surviving a price refresh without selecting or sending", async t => {
  const c = await reviewWithChoice(t);
  if (!c) return;
  const sent = c.kit.mailer.sent.length;
  const bubble = c.button("Ask in chat about Album");
  assert.equal(await bubble.count(), 1);
  await bubble.click();
  assert.equal(await c.album.isChecked(), false);
  const input = c.app.getByRole("textbox", { name: "Question about Album" });
  await input.fill("Does the album include shipping?");
  await c.page.evaluate(() => (window as any).replay());
  assert.equal(await input.inputValue(), "Does the album include shipping?");
  await c.album.check();
  await c.app.getByText("$4,950.00").first().waitFor();
  assert.equal(await input.inputValue(), "Does the album include shipping?");
  await c.app.getByRole("button", { name: "Ask in chat", exact: true }).click();
  await input.waitFor({ state: "detached" });
  assert.equal(c.said.length, 1);
  assert.equal(c.said[0][0], "ui/message");
  const prompt = c.said[0][1].content[0].text;
  assert.ok(prompt.includes("Does the album include shipping?") && prompt.includes(c.id));
  assert.match(prompt, /revision 1, part "album"/);
  assert.doesNotMatch(prompt, /\/notes\//);
  assert.deepEqual(c.calls, ["try_answers"]);
  assert.equal((await c.kit.service.state(c.id)).asks.length, 0);
  assert.equal(c.kit.mailer.sent.length, sent);
  assert.equal(await c.album.isChecked(), true);
});

test("a slow price refresh cannot replace another agreement delivered in the same frame", async t => {
  const c = await reviewWithChoice(t);
  if (!c) return;
  const { documentId } = (await c.kit.send("Second shoot")).structuredContent;
  const second = await c.kit.call("read_agreement", { link: "/d/" + documentId });
  await c.button("Ask in chat about Album").click();
  await c.app.getByRole("textbox", { name: "Question about Album" }).fill("Only for this reader");
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  c.host.override = async (name, args) => { const response = await c.kit.call(name, args); await gate; return response; };
  try {
    await c.album.check();
    await c.app.locator("#root.busy").waitFor();
    await c.page.evaluate((v: unknown) => (window as any).deliver(v), second);
    await c.app.getByText("Second shoot").first().waitFor();
    assert.equal(await c.button("Continue to sign").isEnabled(), true);
  } finally { resume(); }
  await c.page.waitForFunction(() => (window as any).lastReply === "try_answers");
  assert.equal(await c.app.getByText("Second shoot").count(), 1);
  assert.equal(await c.album.count(), 0);
  assert.equal(await c.app.locator(".clause-editor").count(), 0);
  assert.equal(c.said.length, 0);
});

test("a withdrawal closes the hosted reader on the next price check, even after replay", async t => {
  const c = await reviewWithChoice(t);
  if (!c) return;
  await c.kit.service.withdraw(c.id);
  await c.album.check();
  await c.page.waitForFunction(() => (window as any).lastReply === "try_answers");
  await c.page.evaluate(() => (window as any).deliver());
  assert.equal(await c.app.locator(".letter-state").textContent(), "Withdrawn");
  assert.equal(await c.app.locator("input,button").count(), 0);
  assert.doesNotMatch(await c.app.locator("#root").innerText(), /Photography|Album|4,200|signed/i);
});

test("the sender can still see history after withdrawal without a Signed badge", async t => {
  const kit = await setup(t, "page");
  const { documentId } = (await kit.send("Studio rental")).structuredContent;
  await kit.service.withdraw(documentId);
  const data = await kit.call("get_document", { documentId });
  const c = await draw(t, kit, "get_document", data);
  if (!c) return;
  await c.app.getByText("Studio rental").first().waitFor();
  assert.equal(await c.app.locator(".letter-state").textContent(), "Withdrawn");
  assert.ok(await c.app.getByText("Photography").count());
  assert.equal(await c.button(/sign|download|client/i).count(), 0);
});

test("a withdrawn agreement retires a pending request in chat", async t => {
  const kit = await setup(t, "page");
  const { documentId } = (await kit.send("Photo session")).structuredContent;
  const link = "/d/" + documentId;
  const draft = await kit.call("write_out_change", { link, text: "Please change the date." });
  const c = await draw(t, kit, "write_out_change", draft);
  if (!c) return;
  await c.button("Approve & send").click();
  await c.button("Check for updates").waitFor();
  await kit.service.withdraw(documentId);
  await c.button("Check for updates").click();
  await c.page.waitForFunction(() => (window as any).lastReply === "read_agreement");
  await c.page.evaluate(() => (window as any).deliver());
  assert.equal(await c.app.locator(".letter-state").textContent(), "Withdrawn");
  assert.equal(await c.app.locator("button").count(), 0);
  assert.deepEqual(c.calls, ["ask_sender", "read_agreement"]);
});

test("the signing deadline closes an open review on the next refresh and still permits reading", async t => {
  const c = await reviewWithChoice(t, new Date(Date.now() + 3600_000).toISOString());
  if (!c) return;
  await c.button("Continue to sign").waitFor();
  c.kit.later(2);
  await c.album.check();
  await c.page.waitForFunction(() => (window as any).lastReply === "try_answers");
  await c.page.evaluate(() => (window as any).deliver());
  assert.equal(await c.app.locator(".letter-state").textContent(), "Expired");
  assert.equal(await c.button(/sign|suggest/i).count(), 0);
  assert.equal(await c.album.isDisabled(), true);
  assert.ok(await c.button("Open agreement").isEnabled());
  const read = await c.kit.call("read_agreement", { link: "/d/" + c.id });
  assert.equal(read.structuredContent.agreement.expired, true);
  assert.match(read.structuredContent.agreement.about, /expired/i);
  const sender = await c.kit.call("get_document", { documentId: c.id });
  assert.equal(sender.structuredContent.expired, true);
  assert.match(sender.structuredContent.view.closed, /expired/i);
  assert.equal((await c.kit.service.state(c.id)).status, "open");
});

test("a fresh reader of an expired offer has no signing controls or pass", async t => {
  const kit = await setup(t);
  const { documentId } = (await kit.send("Photo session")).structuredContent;
  const original = await kit.service.doc(documentId);
  await kit.service.revise(documentId, { ...original.doc, expiresAt: new Date(Date.now() + 3600_000).toISOString() }, "Closes today");
  kit.later(2);
  const link = "/d/" + documentId;
  for (const name of ["read_agreement", "try_answers"]) {
    const result = await kit.call(name, { link, perspective: "reader" });
    assert.match(result.structuredContent.view.closed ?? "", /expired/i);
    assert.equal(result._meta?.["yesdoc/pass"], undefined);
    assert.equal(result.structuredContent.view.sign, undefined);
  }
});

test("the reader and the sender both keep their layout until their change is confirmed", async t => {
  const kit = await setup(t, "page");
  const { documentId } = (await kit.send("Photography")).structuredContent;
  const link = "/d/" + documentId;
  const wanted = structuredClone((await kit.service.doc(documentId)).doc);
  const part = wanted.parts[0]!;
  assert.equal(part.kind, "lines");
  part.items[0]!.text = "Studio photography";
  const change = await kit.call("write_out_change", { link, wanted, text: "Can we specify the studio?" });
  async function pending(c: Exclude<Awaited<ReturnType<typeof draw>>, void>, label: RegExp) {
    const root = c.app.locator("#root");
    const height = () => root.evaluate((e: HTMLElement) => e.getBoundingClientRect().height);
    const before = await height();
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    c.host.override = async () => { await gate; };
    try {
      await c.button(label).click();
      await c.app.getByText(/Sending/).first().waitFor();
      assert.equal(await height(), before);
    } finally { resume(); }
  }
  const reader = await draw(t, kit, "write_out_change", change);
  if (!reader) return;
  await reader.button("Approve & send").waitFor();
  await pending(reader, /Approve & send/);
  await reader.button("Check for updates").waitFor();
  const sender = await draw(t, kit, "get_document", await kit.call("get_document", { documentId }));
  if (!sender) return;
  await sender.button("Review changes").click();
  await sender.button("Review revision").click();
  await pending(sender, /^Send .*revision/);
  await sender.app.getByText(/Revision saved/).waitFor();
  assert.equal((await kit.service.state(documentId)).rev, 2);
  assert.deepEqual(reader.calls, ["ask_sender"]);
  assert.deepEqual(sender.calls, ["answer_ask"]);
});

test("an empty desk can refresh, stays current on host replay and reports one initial size", async t => {
  const kit = await setup(t);
  const card = await draw(t, kit, "list_documents", await kit.call("list_documents"));
  if (!card) return;
  await card.app.locator(".desk-empty").waitFor();
  assert.equal(await card.button("Refresh").count(), 1);
  await card.page.waitForFunction(() => (window as any).heights.length > 0);
  assert.equal(await card.page.evaluate(() => (window as any).heights.length), 1);
  await kit.send("New agreement");
  await card.button("Refresh").click();
  const item = card.app.locator(".desk-row").filter({ hasText: "New agreement" });
  await item.waitFor();
  await card.page.evaluate(() => (window as any).deliver());
  await card.page.evaluate(() => (window as any).replay());
  await card.page.waitForTimeout(100);
  assert.equal(await item.isVisible(), true);
  card.host.override = () => ({ isError: true });
  await card.button("Refresh").click();
  await card.app.getByText(/Couldn’t refresh/).waitFor();
  assert.equal(await item.isVisible(), true);
});

test("status and dates share one card and fetch fresh results without carrying over reminder consent", async t => {
  const kit = await setup(t);
  await kit.send("First appointment");
  kit.later(25);
  const card = await draw(t, kit, "list_documents", await kit.call("list_documents", { limit: 8 }));
  if (!card) return;
  const queries: object[] = [];
  card.host.override = (_name, args) => { queries.push(args); };
  await card.button("Remind Sam Okafor about First appointment").click();
  await card.button("Email Sam Okafor?").waitFor();
  await card.button("Coming up").click();
  await card.app.getByRole("heading", { name: "Coming up" }).waitFor();
  await card.page.evaluate(() => (window as any).replay());
  await card.app.getByText(/Next 30 days/).waitFor();
  await kit.propose("Studio rental");
  await card.button("Agreements").click();
  await card.app.getByText("Studio rental").waitFor();
  assert.equal(await card.button("Email Sam Okafor?").count(), 0);
  assert.equal(await card.button("Remind Sam Okafor about First appointment").count(), 1);
  assert.deepEqual(card.calls, ["coming_up", "list_documents"]);
  assert.deepEqual(queries, [{ days: 30 }, { limit: 8 }]);
  assert.equal(kit.mailer.sent.length, 1);
  assert.equal(card.said.length, 0);
  assert.ok(await card.app.locator("body").evaluate((body: HTMLElement) => body.scrollWidth <= body.clientWidth));

  // A response for another date range isn't the view the sender requested.
  card.host.override = () => kit.call("coming_up", { days: 7 });
  await card.button("Coming up").click();
  await card.app.getByText(/Couldn’t switch/).waitFor();
  assert.equal(await card.app.getByText("Studio rental").count(), 1);
});

test("a partial scan never clears the sender’s queue or implies no dates are due", async t => {
  const kit = await setup(t);
  await kit.docs.add("a".repeat(22), new Date().toISOString());
  const desk = await kit.call("list_documents");
  assert.equal(desk.structuredContent.unreadable.length, 1);
  assert.match(desk._meta["yesdoc/card"].sub, /couldn’t be read/);
  assert.equal(desk._meta["yesdoc/card"].empty.say, undefined);
  const out = await kit.call("list_documents", { awaitingSignature: true });
  assert.doesNotMatch(out._meta["yesdoc/card"].empty.line, /Nobody/);
  assert.equal(out._meta["yesdoc/card"].other, undefined);
  const dates = await kit.call("coming_up");
  assert.doesNotMatch(JSON.stringify(dates), /Nothing is due/);
  assert.match(dates.content[0].text, /couldn’t be read/);
});

test("refreshing after the last filtered result disappears leaves a usable list", async t => {
  const kit = await setup(t);
  for (const title of ["One", "Two", "Three", "Four", "Five", "Six"]) await kit.send(title);
  const old = await kit.call("list_documents");
  // One item needs attention, one is closed and the rest are waiting.
  const rows = old._meta["yesdoc/card"].rows;
  Object.assign(rows[0], { tone: "needs", state: "question", verb: "Reply" });
  Object.assign(rows[1], { tone: "off", state: "expired" });
  const card = await draw(t, kit, "list_documents", old);
  if (!card) return;
  await card.button(/Needs you/).click();
  assert.equal(await card.app.locator(".desk-row").count(), 1);
  assert.match(await card.button(/Waiting/).innerText(), /4/);
  await card.button("Refresh").click();
  await card.app.locator(".desk-foot").getByText(/As of/).waitFor();
  assert.equal(await card.app.locator(".desk-row").count(), 6);
  assert.ok(await card.app.locator("body").evaluate((body: HTMLElement) => body.scrollWidth <= body.clientWidth));
});

test("an uncertain email is not shown as definitely sent or definitely unsent", async t => {
  const kit = await setup(t);
  await kit.send("First");
  await kit.send("Second");
  kit.later(25);
  const card = await draw(t, kit, "list_documents", await kit.call("list_documents"));
  if (!card) return;
  card.host.override = () => ({ structuredContent: { reminded: false } });
  await card.button("Remind Sam Okafor about First").click();
  await card.button("Email Sam Okafor?").click();
  await card.button("Sending…").waitFor({state:"detached"});
  assert.equal(await card.button("Unconfirmed").count(), 1);
  card.host.override = () => ({ isError: true, structuredContent: { code: "too_soon", reminded: false } });
  await card.button("Remind Sam Okafor about Second").click();
  await card.button("Email Sam Okafor?").click();
  await card.button("Recent attempt").waitFor();
  assert.deepEqual(card.calls, ["send_reminder", "send_reminder"]);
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

/** Two pages the buyers sign before the sellers do. */
async function pages({ call, service }: Awaited<ReturnType<typeof setup>>) {
  const file = await PDFDocument.create();
  for (let n = 0; n < 2; n++) file.addPage([612, 792]).drawText("Residential purchase contract", { x: 40, y: 740, size: 14 });
  const { pdf } = await service.upload(await file.save());
  const signers = [["ada", 1], ["ben", 1], ["cy", 2], ["di", 2]].map(([id, order]) => ({ id, order, name: `${String(id)[0]!.toUpperCase()}${String(id).slice(1)} Holt`, email: `${id}@example.test` }));
  const proposed = await call("propose_document", {
    document: { yesdoc: 1, title: "Purchase contract", date: "2026-12-13", from: { name: "Half Light Realty" }, to: { name: "Ada Holt" }, currency: "CAD", signers,
      parts: [{ kind: "text", id: "deal", text: "The buyers offer to purchase 12 Lakeview Crescent." }] },
    form: { pdf, name: "Purchase contract", places: signers.map((one, n) => ({ signer: one.id, kind: "signature", page: 2, x: 40, y: 100 + n * 90, w: 200, h: 40 })) },
  });
  assert.ok(!proposed.isError, proposed.content[0].text);
  return { proposed, to: signers.map((one) => one.email) };
}

async function contract(kit: Awaited<ReturnType<typeof setup>>) {
  const { proposed, to } = await pages(kit);
  const sent = await kit.call("send_document", { proposalId: proposed.structuredContent.proposalId, to, totalCents: 0 });
  assert.ok(!sent.isError, sent.content[0].text);
  return sent;
}

test("pages given beside the document are kept, and sent from the card in signing order", async t => {
  const kit = await setup(t);
  const { proposed } = await pages(kit);
  assert.equal(proposed.structuredContent.preview.form.places.length, 4);
  const twice = await kit.call("propose_document", { document: { form: {} }, form: {} });
  assert.match(twice.content[0].text, /once, as `form` inside `document`/);
  const card = await draw(t, kit, "propose_document", proposed);
  if (!card) return;
  await card.button("Review draft").click();
  await card.button("Send for signature").click();
  await card.app.getByText("Sent to Ada Holt, Ben Holt", { exact: true }).waitFor();
  await card.app.getByText("Cy Holt, Di Holt get an email when it’s their turn.").waitFor();
  assert.deepEqual(kit.mailer.sent.map((one) => one.to).sort(), ["ada@example.test", "ben@example.test"]);
});

test("with a signing order, the receipt says who was emailed and who waits their turn", async t => {
  const kit = await setup(t);
  const sent = await contract(kit);
  assert.deepEqual(kit.mailer.sent.map((one) => one.to).sort(), ["ada@example.test", "ben@example.test"]);
  assert.match(sent.structuredContent.say, /to Ada Holt and Ben Holt\. .*Cy Holt and Di Holt get an email when it's their turn\.$/);
  assert.match(sent.content[0].text, /emailed to Ada Holt and Ben Holt\)/);
  const card = await draw(t, kit, "send_document", sent);
  if (!card) return;
  await card.app.getByText("Cy Holt and Di Holt are emailed when it’s their turn to sign.").waitFor();
});

test("an agreement on uploaded pages shows those pages in the chat, all of them on a press", async t => {
  const kit = await setup(t);
  const { documentId } = (await contract(kit)).structuredContent;
  const card = await draw(t, kit, "get_document", await kit.call("get_document", { documentId }));
  if (!card) return;
  const drawn = card.app.locator(".pages canvas");
  await card.button("Read all 2 pages").click();
  await card.app.getByRole("img", { name: "Page 2" }).waitFor();
  assert.equal(await drawn.count(), 2);
  await card.button("Show less").click();
  assert.equal(await drawn.count(), 1);
  // Pages that can't be read say where to read them, and the rest of the card stands.
  const lost = await kit.call("get_document", { documentId });
  const text = JSON.stringify(lost).replaceAll("/form.pdf?", "/gone.pdf?");
  const broken = await draw(t, kit, "get_document", JSON.parse(text));
  if (!broken) return;
  await broken.app.getByText("The pages couldn’t be shown here. Open the agreement to read them.").waitFor();
  await broken.app.getByText("The buyers offer to purchase 12 Lakeview Crescent.").waitFor();
});

test("what is coming up is drawn by date, and pressing one opens its agreement", async t => {
  const kit = await setup(t);
  const none = await kit.call("coming_up");
  assert.equal(none.content[0].text, "Nothing is due in the next 30 days.");
  assert.equal((await kit.call("coming_up", { days: 0 })).isError, true);
  const soon = new Date(Date.now() + 5 * 86400_000).toISOString();
  const { proposalId } = (await kit.call("propose_document", { document: {
    yesdoc: 1, title: "Studio rental", date: "2026-12-13", expiresAt: soon, from: { name: "Half Light Photo" }, to: { name: "Sam Okafor" }, currency: "CAD",
    signers: [{ id: "sam", name: "Sam Okafor", email: "sam@example.test" }],
    parts: [{ kind: "lines", id: "work", items: [{ id: "day", text: "Studio", qty: 1, unitCents: 90000 }] }],
  } })).structuredContent;
  const { documentId } = (await kit.call("send_document", { proposalId, to: ["sam@example.test"], totalCents: 90000 })).structuredContent;
  const result = await kit.call("coming_up");
  assert.deepEqual(result.structuredContent.items.map((one: any) => [one.documentId, one.kind, one.days]), [[documentId, "expires", 5]]);
  const card = await draw(t, kit, "coming_up", result);
  if (!card) return;
  await card.app.getByRole("heading", { name: "Coming up" }).waitFor();
  assert.equal(await card.app.locator(".leaf b").innerText(), String(Number(soon.slice(8, 10))));
  await card.button("Agreements").click();
  await card.app.getByRole("heading", { name: "Your agreements" }).waitFor();
  await card.button("Coming up").click();
  await card.button(/Expires unsigned/).click();
  for (let n = 0; n < 40 && card.said.length < 2; n++) await card.page.waitForTimeout(50);
  assert.match(JSON.stringify(card.said), /Show me “Studio rental” for Sam Okafor/);
});

for (const hours of [0, 1]) test(`a chat reopened ${hours ? "an hour" : "seconds"} after sending elsewhere recovers the receipt`, async t => {
  const kit = await setup(t);
  kit.later(-hours);
  const old = await kit.propose("Wedding day coverage");
  const { proposalId } = old.structuredContent;
  assert.ok(!(await kit.call("send_document", { proposalId, to: ["sam@example.test"], totalCents: 420000 })).isError);
  const card = await draw(t, kit, "propose_document", old);
  if (!card) return;
  await card.app.getByText("Sent", { exact: true }).waitFor();
  assert.deepEqual(card.calls, ["card_form_status"]);
  assert.equal(await card.button("Review and send").count(), 0);
  assert.equal(kit.mailer.sent.length, 1);
});
