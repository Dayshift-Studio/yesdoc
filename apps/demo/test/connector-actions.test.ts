import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { fileSealKey, SigningService, SqliteStore } from "@yesdoc/core";
import { createConnector, type ConnectorOptions } from "../src/connector.ts";
import { accountFormLibrary } from "../src/form-library.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { memoryProposals } from "../src/proposals.ts";

const home = mkdtempSync(join(tmpdir(), "yesdoc-connector-actions-"));
test.after(() => rmSync(home, { recursive: true, force: true }));
const sealKey = fileSealKey({ dir: home });
const business = "glazier";
const documentId = "J1pQ8aDPxYfUceWsPLqU7g";
const unused = async () => assert.fail("unexpected call");

async function setup(options: Pick<ConnectorOptions, "scheduling" | "localPdfUpload" | "fetch" | "templates" | "canSaveTemplates" | "send" | "now"> = {}) {
  const docs = memoryDocIndex();
  await docs.add(documentId, "2026-12-14T17:00:00Z", business);
  const connector = createConnector({
    service: new SigningService({ store: new SqliteStore(":memory:"), demo: true, sealKey }),
    docs, proposals: memoryProposals(), publicUrl: "https://yesdoc.test", read: unused, tried: unused, ...options,
  });
  async function rpc(method: string, params = {}, as = business) {
    const result = await connector.handle({ jsonrpc: "2.0", id: 1, method, params }, as);
    assert.ok(result && !Array.isArray(result));
    assert.ok(!result.error, result.error?.message);
    return result.result as any;
  }
  const tool = (name: string, args = {}, as = business) => rpc("tools/call", { name, arguments: args }, as);
  return { rpc, tool };
}

test("only a connector equipped for scheduling advertises how to ask a signer about a time", async () => {
  const { rpc } = await setup({ scheduling: { enable: unused, offer: unused, cancel: unused } });
  const { instructions } = await rpc("initialize");
  assert.match(instructions, /enable_schedule.*offer_schedule.*get_document/);
  const { tools } = await rpc("tools/list");
  for (const name of ["enable_schedule", "offer_schedule", "cancel_schedule"]) {
    const tool = tools.find((item: any) => item.name === name);
    assert.equal(tool.annotations.readOnlyHint, false);
    assert.equal(tool.annotations.openWorldHint, name === "offer_schedule");
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.ok(!tool._meta?.["openai/widgetAccessible"]);
    assert.ok(tool.inputSchema.required.includes(name === "offer_schedule" ? "reference" : "confirmed"));
  }
  const offline = await setup();
  assert.doesNotMatch((await offline.rpc("initialize")).instructions, /enable_schedule/);
  assert.ok(!(await offline.rpc("tools/list")).tools.some((tool: any) => tool.name.endsWith("_schedule")));
  assert.equal((await offline.tool("enable_schedule", { documentId })).isError, true);
});

test("a local PDF handoff uses only a digest and a private upload credential, never the file or a recipient", async () => {
  const localSha256 = "6b".repeat(32);
  const transfer = { uploadUrl: "https://yesdoc.test/business/upload/private", token: "Q".repeat(43) };
  let calls = 0;
  const { tool, rpc } = await setup({ localPdfUpload: async (owner, digest) => {
    calls++;
    assert.equal(owner, business);
    assert.equal(digest, localSha256);
    return transfer;
  } });
  const request = { selfSign: true, localSha256 };
  for (const extra of [{ selfSign: "true" }, { selfSign: false }, { localSha256: "" }, { localSha256: [localSha256] },
    { localSha256: localSha256 + "0" }, { to: "sam@example.test" }, { pdf: localSha256 }, { file: {} }, { url: "https://example.test/" }]) {
    const rejected = await tool("upload_form", { ...request, ...extra });
    assert.equal(rejected.isError, true);
  }
  assert.equal(calls, 0);
  const response = await tool("upload_form", request);
  assert.ok(!response.isError);
  assert.equal(calls, 1);
  const { preview, ...credential } = response.structuredContent;
  assert.deepEqual(credential, transfer);
  assert.deepEqual(preview.blocks, []);
  assert.match(preview.status, /review.*YesDoc/i);
  assert.doesNotMatch(JSON.stringify(preview), /https?:|QQQQ|6b6b6b/);
  assert.ok(response.content[0].text.includes(transfer.uploadUrl));
  assert.ok(response.content[0].text.includes(transfer.token));
  assert.match(response.content[0].text, /POST.*application\/pdf.*Bearer.*redirect/i);
  const listed = (await rpc("tools/list")).tools.find((item: any) => item.name === "upload_form");
  assert.ok(listed.inputSchema.properties.localSha256);
  const unavailable = await (await setup()).tool("upload_form", request);
  assert.equal(unavailable.isError, true);
  assert.match(unavailable.content[0].text, /\/business\/upload\?self=1/);
});

const rule = {
  id: "rule-17", n: 1, signerId: "jamie", kind: "delivery" as const, reference: "#4821",
  rev: 1, createdAt: "2027-05-03T16:00:00Z", status: "watching" as const,
};
const enable = { documentId, id: rule.id, n: rule.n, signerId: rule.signerId, kind: rule.kind, reference: rule.reference, confirmed: true };

test("the business must authorize one exact order, version, signer and kind before scheduling", async () => {
  let count = 0;
  const { tool } = await setup({ scheduling: {
    enable: async (owner, id, input) => {
      count++;
      assert.equal(owner, business);
      assert.equal(id, documentId);
      assert.deepEqual(input, { id: "rule-17", n: 1, signerId: "jamie", kind: "delivery", reference: "#4821" });
      return rule;
    },
    offer: unused, cancel: unused,
  } });
  const wrongOwner = await tool("enable_schedule", enable, "another-account");
  assert.equal(wrongOwner.structuredContent.code, "not_found");
  assert.doesNotMatch(JSON.stringify(wrongOwner), /jamie|4821/);
  for (const patch of [{ confirmed: false }, { confirmed: "true" }, { confirmed: undefined }, { n: "1" }, { n: 0 },
    { signerId: ["jamie"] }, { reference: "supplier@example.test" }, { id: "https://untrusted" }, { kind: "payment" },
    { email: "copy@example.test" }, { link: "https://untrusted" }, { documentId: [documentId] }]) {
    assert.equal((await tool("enable_schedule", { ...enable, ...patch })).isError, true);
  }
  assert.equal(count, 0);
  const allowed = await tool("enable_schedule", enable);
  assert.equal(count, 1);
  assert.equal(allowed.structuredContent.rule.status, "watching");
  assert.match(allowed.content[0].text, /watch.*source|source.*watch/i);
  assert.doesNotMatch(JSON.stringify(allowed), /https?:/);
});

test("an offer cannot redirect the notification or answer it, and replay never claims another email", async () => {
  const input = { id: rule.id, reference: rule.reference, eventId: "evt-51",
    start: "2027-05-18T14:00:00Z", end: "2027-05-18T18:00:00Z", timeZone: "America/Edmonton" };
  const offer = { documentId, ...input };
  let calls = 0;
  const { tool } = await setup({ scheduling: {
    enable: unused, cancel: unused,
    offer: async (owner, id, args) => {
      assert.equal(owner, business);
      assert.equal(id, documentId);
      assert.deepEqual(args, input);
      const created = ++calls === 1;
      return { rule: { ...rule, ...args, status: "pending" }, created, ...(created ? { mailed: false } : {}) };
    },
  } });
  assert.equal((await tool("offer_schedule", offer, "another-account")).isError, true);
  for (const patch of [{ eventId: "" }, { reference: null }, { timeZone: ["UTC"] }, { signerId: rule.signerId },
    { reply: "yes" }, { confirmed: true }, { cc: ["sam@example.test"] }, { note: "custom request" }, { answer: "confirmed" }]) {
    assert.equal((await tool("offer_schedule", { ...offer, ...patch })).isError, true);
  }
  assert.equal(calls, 0);
  const pending = await tool("offer_schedule", offer);
  assert.equal(pending.structuredContent.created, true);
  assert.equal(pending.structuredContent.mailed, false);
  assert.match(pending.content[0].text, /email.*unconfirmed/i);
  const replay = await tool("offer_schedule", offer);
  assert.equal(replay.structuredContent.created, false);
  assert.equal(replay.structuredContent.mailed, undefined);
  assert.match(replay.content[0].text, /no new.*email/i);
  assert.doesNotMatch(JSON.stringify(replay), /https?:/);
});

test("withdrawing a time request requires fresh business approval for that exact rule", async () => {
  const cancel = { documentId, id: rule.id, confirmed: true };
  let calls = 0;
  const { tool } = await setup({ scheduling: {
    enable: unused, offer: unused,
    cancel: async (owner, id, key) => {
      calls++;
      assert.equal(owner, business);
      assert.equal(id, documentId);
      assert.equal(key, rule.id);
      return { ...rule, status: "cancelled" };
    },
  } });
  assert.equal((await tool("cancel_schedule", cancel, "another-account")).isError, true);
  for (const patch of [{ confirmed: false }, { confirmed: "true" }, { signerId: rule.signerId }, { id: " * " }])
    assert.equal((await tool("cancel_schedule", { ...cancel, ...patch })).isError, true);
  assert.equal(calls, 0);
  const result = await tool("cancel_schedule", cancel);
  assert.equal(result.structuredContent.rule.status, "cancelled");
  assert.equal(calls, 1);
  assert.match(result.content[0].text, /stop watching/i);
});

test("a host with a cached tool list can discover signing and time approvals through get_schema", async () => {
  const { tool } = await setup({ scheduling: { enable: unused, offer: unused, cancel: unused }, localPdfUpload: unused });
  const reply = await tool("get_schema");
  const workflows = reply.structuredContent.workflows;
  // The directory refuses tools that send an assistant to another address for its instructions.
  assert.doesNotMatch(JSON.stringify(workflows), /agents\.md/);
  assert.match(workflows.signMyPdf, /selfSign.*localSha256/);
  assert.match(workflows.signMyPdf, /https:\/\/yesdoc.test\/business\/upload\?self=1/);
  assert.match(workflows.timeRequests, /enable_schedule.*offer_schedule.*get_document/);
  assert.match(workflows.discovery, /refresh/i);
  assert.match(workflows.savedForms, /upload_form.*save_template.*list_templates.*propose_document/);
  assert.match(workflows.outstandingSignatures, /list_documents.*awaitingSignature/);
  assert.ok(reply.content[0].text.indexOf("enable_schedule") < reply.content[0].text.indexOf('"schema"'));
  const offline = await setup();
  const generic = (await offline.tool("get_schema")).structuredContent.workflows;
  assert.ok(!generic.signMyPdf && !generic.timeRequests);
});

test("concurrent chat uploads survive reconnecting and stay in the verified account", async t => {
  const { sampleForm } = await import("../../../packages/core/test/form-fixture.ts");
  const original = await sampleForm();
  const store = new SqliteStore(":memory:");
  t.after(() => store.db.close());
  const connect = () => setup({
    templates: accountFormLibrary(store),
    canSaveTemplates: async owner => owner !== "guest",
    fetch: (async () => new Response(Buffer.from(original), { headers: { "content-type": "application/pdf" } })) as typeof fetch,
  });
  const { tool } = await connect();
  const file = { download_url: "https://files.example.com/first", file_id: "file-1" };
  assert.equal((await tool("upload_form", { file, saveAs: "Seller" }, "guest")).isError, true);
  assert.equal((await tool("upload_form", { file, saveAs: "Seller", selfSign: true })).isError, true);
  const names = ["Buyer", "Seller", "Transfer"];
  const results = await Promise.all(names.map(saveAs => tool("upload_form", { file, saveAs })));
  assert.ok(results.every(item => !item.isError));
  assert.doesNotMatch((await accountFormLibrary(store).read(business))!, /file-1|files.example/);
  const next = await connect();
  const saved = await next.tool("list_templates");
  assert.deepEqual(saved.structuredContent.templates.map((t: any) => t.name), names);
  assert.deepEqual((await next.tool("list_templates", {}, "other")).structuredContent.templates, []);
  for (const name of ["upload_form", "edit_template", "remove_template"]) {
    const attempted = await next.tool(name, { template: "Buyer" }, "other");
    assert.match(attempted.content[0].text, /No saved form/);
  }
  assert.deepEqual((await tool("list_templates")).structuredContent, saved.structuredContent);
});

test("PDF approval belongs to one sender and proposal, expires, and keeps first-send verification", async () => {
  const { sampleForm } = await import("../../../packages/core/test/form-fixture.ts");
  const original = await sampleForm();
  let clock = Date.parse("2026-12-13T18:00:00Z");
  let attempts = 0;
  const { tool } = await setup({
    now: () => new Date(clock),
    send: async () => { attempts++; return "unconfirmed"; },
    fetch: (async () => new Response(Buffer.from(original), { headers: { "content-type": "application/pdf" } })) as typeof fetch,
  });
  const file = { download_url: "https://files.example.com/listing", file_id: "file-1" };
  const uploaded = await tool("upload_form", { file });
  const document = {
    yesdoc: 1, title: "Listing", date: "2026-12-13", currency: "CAD",
    from: { name: "Realty", email: "tom@example.com" }, to: { name: "Erin" },
    signers: [{ id: "owner", name: "Erin", email: "erin@example.com" }],
    parts: [{ kind: "text", id: "term", text: "List through March 31." }],
    form: { pdf: uploaded.structuredContent.pdf, places: [{ signer: "owner", kind: "signature", page: 2, x: 50, y: 520, w: 220, h: 26 }] },
  };
  const draft = await tool("propose_document", { document });
  assert.ok(!draft.isError, draft.content[0].text);
  const proposalId = draft.structuredContent.proposalId;
  const args = { proposalId, pass: draft._meta["yesdoc/formPass"], confirmed: true, to: ["erin@example.com"], cc: [], senderEmail: "tom@example.com" };
  for (const name of ["card_send_form", "card_form_status"]) {
    const wrongAccount = await tool(name, name === "card_send_form" ? args : { proposalId }, "other");
    assert.ok(wrongAccount.isError);
    assert.doesNotMatch(JSON.stringify(wrongAccount), /erin@example/);
  }
  const other = await tool("propose_document", { document: { ...document, title: "Another listing" } });
  assert.ok(!other.isError, other.content[0].text);
  assert.ok((await tool("card_send_form", { ...args, proposalId: other.structuredContent.proposalId })).isError);
  assert.equal(attempts, 0);
  const verify = await tool("card_send_form", args);
  assert.equal(verify.structuredContent.sent, false);
  assert.equal(verify.structuredContent.reviewUrl, "https://yesdoc.test/business/proposed/" + proposalId);
  clock += 6 * 3600 * 1000;
  assert.equal((await tool("card_send_form", args)).structuredContent.code, "review_required");
  assert.equal(attempts, 1);
});
