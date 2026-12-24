// MCP Events end to end: an assistant subscribes over the connector, a client
// gives notice, and Convex posts to the assistant's callback. The callback is
// a stand-in for node:https, so nothing leaves the machine.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import test, { type TestContext } from "node:test";

import { fileSealKey, memoryMailer, sha256, SigningService, termReviews } from "@yesdoc/core";
import { createApp } from "@yesdoc/demo/src/app.ts";
import { sampleDoc } from "@yesdoc/demo/src/draft-form.ts";
import { convexTest } from "convex-test";

import schema from "../convex/schema.ts";
import { ConvexStore, type ConvexCalls } from "../src/convex-store.ts";

const key = "temporary-test-only-key-for-store";
const secret = "whsec_" + Buffer.alloc(32, 7).toString("base64");
const url = "https://hooks.assistant.dev/yesdoc";
const mark = [[[10, 50], [40, 20], [90, 60]]] as [number, number][][];

async function setup(t: TestContext, signed = false) {
  const home = mkdtempSync(tmpdir() + "/yesdoc-events-");
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const now = Date.parse("2026-12-22T18:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  process.env.YESDOC_STORE_KEY = key;
  const posts: { url: string; headers: Record<string, string>; body: any }[] = [];
  const callback = { status: 200 };
  t.mock.method(https, "request", ((to: string, options: any, then: (response: any) => void) => Object.assign(new EventEmitter(), {
    end(text: string) {
      const body = JSON.parse(text);
      const { "webhook-id": id, "webhook-timestamp": at, "webhook-signature": signature } = options.headers;
      assert.equal(signature, "v1," + createHmac("sha256", Buffer.alloc(32, 7)).update(`${id}.${at}.${text}`).digest("base64"));
      posts.push({ url: to, headers: options.headers, body });
      const response = Object.assign(new EventEmitter(), { statusCode: callback.status, setEncoding() {}, destroy() {} });
      then(response);
      if (body.type === "verification") response.emit("data", JSON.stringify({ challenge: body.challenge }));
      response.emit("end");
    },
  })) as any);
  const runtime = convexTest(schema, {
    "../convex/store.ts": () => import("../convex/store.ts"),
    "../convex/hooks.ts": () => import("../convex/hooks.ts"),
    "../convex/events.ts": () => import("../convex/events.ts"),
    "../convex/_generated/api.js": async () => ({}),
  });
  const store = new ConvexStore(runtime as unknown as ConvexCalls, key);
  const service = new SigningService({ store, demo: true, sealKey: fileSealKey({ dir: home }) });
  const docs = store.docIndex(), accounts = store.accounts(), oauth = store.oauth();
  const at = new Date().toISOString();
  const connect = async (id: string, email: string) => {
    const token = id.repeat(43);
    await accounts.ensure({ id: id.repeat(22), email, createdAt: at });
    await oauth.putToken({ account: id.repeat(22), kind: "access", hash: sha256(token), clientId: "chat", grant: "grant-" + id, createdAt: at, expiresAt: "2030-01-01T00:00:00Z" });
    // Not fetch: it keeps timers of its own, which stop when the mocked ones do.
    return (method: string, params: unknown = {}) => new Promise<any>((done, fail) => {
      const call = request(publicUrl + "/mcp", { method: "POST", agent: false, headers: { "content-type": "application/json", authorization: "Bearer " + token } }, (response) => {
        response.toArray().then((chunks) => done(JSON.parse(Buffer.concat(chunks).toString())), fail);
      });
      call.on("error", fail);
      call.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }));
    });
  };
  const server = createServer((req, res) => void app(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const publicUrl = "http://127.0.0.1:" + (server.address() as { port: number }).port;
  const app = createApp({ accounts, oauth, events: store.eventSubs(), service, store, docs, businessKey: "demo-business-key", demo: false, publicUrl, links: { mailer: memoryMailer(), from: "test@example.org" } });
  const sender = await connect("s", "office@example.org"), stranger = await connect("x", "other@example.org");

  const job = sampleDoc("2026-12-22");
  job.title = "Social media retainer";
  job.signers = [{ id: "client", name: "Sam Rivera", email: "sam@example.org" }];
  job.parts = [
    { kind: "lines", id: "work", items: [{ id: "social", text: "Social media", qty: 6, unit: "month", unitCents: 85000 }] },
    { kind: "term", id: "duration", months: 6, renews: true, noticeDays: 30 },
  ];
  const { docId } = await service.create(job);
  await docs.add(docId, at, "s".repeat(22));
  if (signed) {
    const { n } = await service.freeze(docId, 1);
    const code = await service.requestCode(docId, n, "client");
    await service.sign(docId, { challengeId: code.challengeId, code: code.demoCode!, typedName: "Sam Rivera", mark, agree: true });
  }

  // Drawing the signed PDF waits on real timers. From here Convex's scheduler runs on these.
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now });
  const tick = async (ms: number) => {
    t.mock.timers.tick(ms);
    await runtime.finishInProgressScheduledFunctions();
  };
  const act = async (side: "sender" | "signer", action: string) => {
    const state = await service.state(docId);
    const term = (await service.signedTerms(state))!.due!.term!;
    await service.confirmTerm(docId, side, termReviews(docId, state.signed!.n, term, side).find((one) => one.action === action)!.token, state.head.hash);
    await tick(50);
  };
  const subscribe = (name = "client.term", args = {}, who = sender, ttlMs?: number) => who("events/subscribe", { name, arguments: args, delivery: { mode: "webhook", url, secret }, cursor: null, ttlMs });
  const news = () => posts.filter((one) => one.body.type !== "verification");
  const rows = () => runtime.run((ctx) => ctx.db.query("hostEventSubs").collect());
  return { sender, stranger, store, service, oauth, docId, tick, act, subscribe, posts, news, callback, rows };
}

test("ChatGPT subscribes once, and hears the moment a client gives notice, with nothing private in the event", async (t) => {
  const { sender, stranger, docId, act, subscribe, posts, news, service, tick } = await setup(t, true);
  const hello = (await sender("initialize", { protocolVersion: "2025-03-26" })).result;
  assert.deepEqual(hello.capabilities.events, {});
  assert.match(hello.instructions, /subscribe to client\.signed.*client\.term/);
  assert.deepEqual((await sender("events/list")).result.events.map((one: any) => one.name), ["client.signed", "client.term", "client.request"]);

  const made = (await subscribe()).result;
  assert.equal(made.refreshBefore, "2027-01-21T18:00:00.000Z");
  assert.equal(posts[0]!.headers["x-mcp-subscription-id"], made.id);
  assert.equal(posts[0]!.body.type, "verification");
  // Another account can ask too, about its own agreements only.
  assert.ok((await subscribe("client.term", {}, stranger)).result.id);
  assert.equal((await subscribe("client.term", { document_id: docId }, stranger)).error.code, -32602);

  // The sender's own request is not news to them. The client's notice is.
  await act("sender", "end");
  assert.equal(news().length, 0);
  await act("signer", "notice");
  assert.equal(news().length, 1);
  const { url: to, headers, body } = news()[0]!;
  assert.equal(to, url);
  assert.equal(headers["x-mcp-subscription-id"], made.id);
  assert.match(body.eventId, /^yd_evt_/);
  assert.equal(headers["webhook-id"], body.eventId);
  assert.deepEqual(body, { eventId: body.eventId, name: "client.term", timestamp: "2026-12-22T18:00:00.050Z", data: { what: "notice.given", document_id: body.eventId }, cursor: null });
  assert.ok(!JSON.stringify(body).includes(docId));

  // The assistant reads the agreement as its person. Nobody else's sign-in opens the event.
  const read = (who: typeof sender) => who("tools/call", { name: "get_document", arguments: { documentId: body.data.document_id } });
  const seen = (await read(sender)).result.structuredContent;
  assert.equal(seen.documentId, docId);
  assert.match(seen.term.fromTheClient[0].what, /^Sam Rivera gave notice\. The agreement ends 2027-06-21\.$/);
  assert.equal((await read(stranger)).result.isError, true);

  // A question is another event, which was not asked for.
  await service.ask(docId, { text: "Do you do reels?" });
  await tick(50);
  assert.equal(news().length, 1);
  await subscribe("client.request", { document_id: docId });
  await service.ask(docId, { text: "And stories?" });
  await tick(50);
  assert.deepEqual([news().length, news()[1]!.body.name, news()[1]!.body.data.what, news()[1]!.body.data.ask], [2, "client.request", "question.received", 2]);
});

test("a missed post is tried again with the same id, and one that is gone ends the subscription", async (t) => {
  const { service, docId, tick, subscribe, news, callback, rows } = await setup(t);
  await subscribe("client.request");
  callback.status = 503;
  await service.ask(docId, { text: "Do you do reels?" });
  await tick(50);
  callback.status = 200;
  await tick(60_001);
  await tick(300_001);
  assert.equal(news().length, 2);
  assert.equal(news()[0]!.body.eventId, news()[1]!.body.eventId);
  assert.notEqual(news()[0]!.headers["webhook-timestamp"], news()[1]!.headers["webhook-timestamp"]);
  callback.status = 410;
  await service.ask(docId, { text: "And stories?" });
  await tick(50);
  assert.equal(news().length, 3);
  assert.equal((await rows()).length, 0);
  await tick(60_001);
  assert.equal(news().length, 3);
});

test("a disconnected assistant, an ended subscription and the off switch send nothing", async (t) => {
  const { sender, store, service, oauth, docId, tick, subscribe, news, rows } = await setup(t);
  t.after(() => { delete process.env.YESDOC_EVENTS; });
  const ask = async () => {
    const { r } = await service.ask(docId, { text: "Do you do reels?" });
    await service.replyToAsk(docId, r, "Yes.");
    await tick(50);
    return news().length;
  };
  await subscribe();
  await subscribe("client.request");
  await sender("events/unsubscribe", { name: "client.request", arguments: {}, delivery: { mode: "webhook", url } });
  assert.equal(await ask(), 0);

  await subscribe("client.request");
  process.env.YESDOC_EVENTS = "off";
  assert.equal(await ask(), 0);
  delete process.env.YESDOC_EVENTS;
  assert.equal(await ask(), 1);

  // Not renewed: it lapses, and its secret is not kept.
  await subscribe("client.request", {}, sender, 3_600_000);
  await tick(3_602_000);
  assert.deepEqual((await rows()).map((one) => one.name), ["client.term"]);
  assert.equal(await ask(), 1);

  await subscribe("client.request");
  assert.equal((await rows()).length, 2);
  await oauth.endGrant("s".repeat(22), "grant-s");
  assert.equal((await rows()).length, 0);
  assert.equal(await ask(), 1);
  assert.equal((await subscribe("client.request")).error.code, -32000);
  // One that was being confirmed as the person disconnected is kept, but never posted to.
  await store.eventSubs().keep({ id: "sub_late", owner: "s".repeat(22), grant: "grant-s", name: "client.request", url, secret, expiresAt: "2027-01-01T00:00:00.000Z" }, new Date().toISOString(), 50);
  assert.equal(await ask(), 1);
});
