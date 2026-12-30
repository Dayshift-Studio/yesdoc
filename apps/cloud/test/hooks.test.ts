import assert from "node:assert/strict";
import test from "node:test";
import { convexTest } from "convex-test";
import { appendLog, LogConflict } from "@yesdoc/core";
import schema from "../convex/schema.ts";
import { eventFor, routes } from "../convex/hooks.ts";
import { ConvexStore, type ConvexCalls } from "../src/convex-store.ts";

const key = "temporary-test-only-key-for-store";
const route = { id: "bot", owner: "sam", url: "https://example.invalid/private", key: "demo-only-routine-key", events: ["change.requested"] };
const doc = "private_agreement_link";

test("outbound notifications follow recorded events, never signature attempts or agreement previews", () => {
  assert.equal(eventFor("asked", '{"text":"free?"}'), "question.received");
  assert.equal(eventFor("asked", '{"signerId":"s"}'), "change.requested");
  assert.equal(eventFor("asked", '{"signerId":"s","declines":true}'), "agreement.declined");
  assert.equal(eventFor("signature", "{}"), undefined);
  assert.equal(eventFor("ask.declined", "{}"), undefined);
  assert.equal(eventFor("signed", "{}"), "agreement.signed");
  assert.equal(eventFor("revised", "{}"), "agreement.revised");
  assert.equal(eventFor("step.paid", "{}"), "payment.recorded");
  assert.equal(eventFor("payment.received", "{}"), "payment.recorded");
  const term = (side: string, action: string, intent = action) => eventFor("term.action", JSON.stringify({ event: { side, action, intent } }));
  assert.equal(term("signer", "notice"), "notice.given");
  assert.equal(term("signer", "renew"), "renewal.requested");
  assert.equal(term("signer", "end"), "early_end.requested");
  assert.equal(term("signer", "accept", "renew"), "renewal.approved");
  assert.equal(term("signer", "decline", "end"), "early_end.declined");
  assert.equal(term("signer", "withdraw", "end"), "early_end.withdrawn");
  assert.equal(term("sender", "notice"), undefined, "their own step is not news to them");
  assert.deepEqual(routes(""), []);
  assert.deepEqual(routes(JSON.stringify([route, route])), []);
  assert.deepEqual(routes(JSON.stringify([{ ...route, url: "http://example.invalid" }])), []);
});

for (const result of [503, 302, 401, 429, 200, 0, 500, 502]) test("owner-only routine delivery with HTTP " + result, async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  process.env.YESDOC_STORE_KEY = key;
  process.env.YESDOC_WEBHOOKS = JSON.stringify([route, { ...route, owner: "another", id: "other" }]);
  t.after(() => { delete process.env.YESDOC_WEBHOOKS; });
  const runtime = convexTest(schema, {
    "../convex/store.ts": () => import("../convex/store.ts"),
    "../convex/hooks.ts": () => import("../convex/hooks.ts"),
    "../convex/_generated/api.js": async () => ({}),
  });
  const store = new ConvexStore(runtime as unknown as ConvexCalls, key);
  const calls: Request[] = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, init) => {
    calls.push(new Request(url, init));
    if (!result && calls.length === 1) throw new Error("lost receipt");
    return new Response(null, { status: calls.length === 1 || result === 500 ? result : 200 });
  };
  const tick = async (ms: number) => {
    t.mock.timers.tick(ms);
    await runtime.finishInProgressScheduledFunctions();
  };
  const at = new Date().toISOString();
  await store.accounts().ensure({ id: route.owner, email: "sam@example.org", createdAt: at });
  const docs = store.docIndex();
  await docs.add(doc, at, route.owner);
  await appendLog(store, doc, { kind: "asked", data: { r: 1, text: "A question" }, at: new Date(at) });
  await appendLog(store, "unowned", { kind: "asked", data: { r: 1, draft: "not ours" }, at: new Date(at) });
  const line = await appendLog(store, doc, { kind: "asked", data: { r: 2, draft: "private", text: "Do it for free" }, at: new Date(at) });
  await assert.rejects(store.appendEvent(doc, line, line.prev), LogConflict);
  await tick(50);
  assert.equal(calls.length, 1);
  const request = calls[0]!;
  assert.equal(request.url, route.url);
  assert.equal(request.method, "POST");
  assert.equal(request.headers.get("Authorization"), "Bearer " + route.key);
  assert.equal(request.redirect, "manual");
  const id = request.headers.get("Idempotency-Key")!;
  assert.match(id, /^yd_evt_/);
  assert.deepEqual(await request.json(), { eventId: id, event: "change.requested", occurredAt: at, ask: 2 });
  assert.equal(await docs.resolveHook!("another", id), null);
  assert.deepEqual(await docs.resolveHook!(route.owner, id), { docId: doc, ask: 2 });
  if (result === 502) delete process.env.YESDOC_WEBHOOKS;
  await tick(60_001);
  const retries = [0, 429, 500, 503].includes(result);
  assert.equal(calls.length, retries ? 2 : 1);
  if (retries) assert.equal(calls[1]!.headers.get("Idempotency-Key"), id);
  await tick(300_001);
  if (result === 500) {
    await tick(1800_001);
    await tick(7200_001);
    await tick(60_001);
    assert.equal(calls.length, 5);
    assert.ok(calls.every(call => call.headers.get("Idempotency-Key") === id));
  }
  const jobs = await runtime.run(ctx => ctx.db.query("hookDeliveries").collect());
  assert.equal(jobs.length, 1);
  const expected = result === 502 ? "stopped" : [0, 429, 503, 200].includes(result) ? "accepted" : "failed";
  assert.equal(jobs[0]!.state, expected);
  assert.doesNotMatch(JSON.stringify(jobs), /demo-only|example.invalid|Do it for free/);
  await tick(7 * 86400_000);
  assert.equal(await docs.resolveHook!(route.owner, id), null);
  assert.equal(calls.length, result === 500 ? 5 : retries ? 2 : 1);
});

test("an authenticated sender follows a webhook back to a real ask, reviews and replies once", async t => {
  const { createServer } = await import("node:http");
  const { memoryMailer, sha256, SigningService, fileSealKey } = await import("@yesdoc/core");
  const { createApp } = await import("@yesdoc/demo/src/app.ts");
  const { sampleDoc } = await import("@yesdoc/demo/src/draft-form.ts");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const home = mkdtempSync(tmpdir() + "/yesdoc-event-");
  t.after(() => rmSync(home,{recursive:true,force:true}));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  process.env.YESDOC_STORE_KEY = key;
  const owner = "s".repeat(22);
  process.env.YESDOC_WEBHOOKS = JSON.stringify([{...route, owner, events:["question.received","change.requested"]}]);
  const original = globalThis.fetch;
  t.after(() => { delete process.env.YESDOC_WEBHOOKS; globalThis.fetch = original; });
  const runtime = convexTest(schema, {
    "../convex/store.ts": () => import("../convex/store.ts"),
    "../convex/hooks.ts": () => import("../convex/hooks.ts"),
    "../convex/_generated/api.js": async () => ({}),
  });
  const store = new ConvexStore(runtime as unknown as ConvexCalls, key);
  const service = new SigningService({store,demo:true,sealKey:fileSealKey({dir:home})});
  const docs = store.docIndex(), accounts = store.accounts(), oauth = store.oauth(), mailer = memoryMailer();
  const createdAt = new Date().toISOString();
  const token = "a".repeat(43);
  await accounts.ensure({id:owner,email:"business@example.org",createdAt});
  await oauth.putToken({account:owner,kind:"access",hash:sha256(token),clientId:"chat",grant:"private",createdAt,expiresAt:new Date(Date.now()+3600000).toISOString()});
  const server = createServer((req,res)=>void app(req,res));
  await new Promise<void>(done=>server.listen(0,"127.0.0.1",done));
  t.after(()=>{server.closeAllConnections();server.close();});
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const publicUrl = "http://127.0.0.1:" + addr.port;
  const app = createApp({ accounts,oauth,service,store,docs,connectorKey:key,businessKey:"demo-business-key",demo:false,publicUrl,links:{mailer,from:"test@example.org"} });
  const tool = async (name:string,args:unknown,bearer=token) => {
    const result = await original(publicUrl + "/mcp",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+bearer},
      body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})});
    return (await result.json() as any).result;
  };
  const events: { eventId:string; ask:number; event:string }[] = [];
  globalThis.fetch = async (url,init) => {
    assert.equal(url,route.url);
    events.push(JSON.parse(String(init?.body)));
    return new Response(null,{status:200});
  };
  const {docId} = await service.create(sampleDoc(createdAt.slice(0,10)));
  await docs.add(docId,createdAt,owner);
  const wanted = structuredClone((await service.doc(docId)).doc);
  wanted.parts.push({kind:"text",id:"termsadded",text:"Add a second visit."});
  await service.ask(docId,{text:"Can we include another visit?",wanted});
  await service.ask(docId,{text:"What time?"});
  t.mock.timers.tick(50);
  await runtime.finishInProgressScheduledFunctions();
  assert.equal(events.length,2);
  const ev = events.find(e=>e.event==="change.requested")!;
  assert.equal(ev.ask,1);
  const ref = {documentId:ev.eventId};
  assert.ok((await tool("get_document",ref,key)).isError);
  const read = (await tool("get_document",ref)).structuredContent;
  assert.equal(read.documentId,docId);
  assert.equal(read.eventAsk,1);
  assert.equal(read.readerAsks.asks[0].review.exact,false, "addition requires full review");
  assert.equal(read.readerAsks.asks[1].kind,"question");
  assert.equal(mailer.sent.length,0);
  const answer = {documentId:docId,ask:1,reply:"Yes, I can quote a second visit.",reviewedHead:read.readerAsks.head};
  assert.equal((await tool("answer_ask",answer)).structuredContent.did,"replied");
  assert.ok((await tool("answer_ask",answer)).isError);
  assert.equal(mailer.sent.length,1);
  const replay = (await tool("get_document",ref)).structuredContent;
  assert.equal(replay.readerAsks.asks[0].answer.replied,answer.reply);
  assert.equal(replay.readerAsks.asks[1].answer,"waiting");
  assert.equal(replay.revision,1);
  assert.equal(events.length,2);
});
