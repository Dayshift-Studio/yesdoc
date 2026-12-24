// MCP Events on their own: what an assistant may ask for, the challenge its
// address answers first, and the connection that only reaches public addresses.
// Delivery from the store is tested in apps/cloud.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { lookup } from "node:dns";
import test from "node:test";

import { EVENTS, kindCarrying } from "../src/event-kinds.ts";
import { callbackUrl, postSigned, publicOnly, secretKey } from "../src/event-post.ts";
import { CHECKS_PER_HOUR, createEvents, MOST_SUBS, type EventSub, type EventSubs } from "../src/events.ts";
import { RpcError } from "../src/rpc.ts";

const secret = "whsec_" + Buffer.alloc(32, 7).toString("base64");
const url = "https://hooks.assistant.dev/yesdoc";
const docId = "d".repeat(22);
const params = { name: "client.term", arguments: {}, delivery: { mode: "webhook", url, secret }, cursor: null };

function setup(answer: (body: { type: string; challenge: string }) => unknown = ({ challenge }) => ({ challenge })) {
  const kept = new Map<string, EventSub>();
  const checks: string[] = [];
  const subs: EventSubs = {
    get: async (id) => kept.get(id),
    keep: async (sub, now, most) => {
      if ([...kept.values()].filter((one) => one.owner === sub.owner && one.id !== sub.id && one.expiresAt > now).length >= most) return false;
      kept.set(sub.id, sub);
      return true;
    },
    drop: async (owner, id) => void (kept.get(id)?.owner === owner && kept.delete(id)),
    check: async (_owner, at, since, most) => checks.filter((one) => one > since).length < most && Boolean(checks.push(at)),
  };
  const posted: { url: string; id: string; body: any; sub: string }[] = [];
  const clock = { t: Date.parse("2026-12-22T18:00:00Z") };
  const events = createEvents({
    subs,
    confirmed: async (owner) => owner !== "guest",
    sentBy: async (owner, id) => owner === "sam" && id === docId,
    now: () => new Date(clock.t),
    post: async (to, id, body) => {
      posted.push({ url: to.url, sub: to.sub, id, body: JSON.parse(body) });
      const said = answer(JSON.parse(body));
      if (said instanceof Error) throw said;
      return typeof said === "number" ? { status: said, text: "" } : { status: 200, text: JSON.stringify(said) };
    },
  });
  return { events, kept, posted, clock };
}
const refusal = async (promise: Promise<unknown>) => {
  const problem = await promise.then(() => assert.fail("was allowed"), (one) => one);
  assert.ok(problem instanceof RpcError, String(problem));
  return [problem.code, ...(problem.data ? [problem.data.reason] : [])];
};

test("each event says what it carries, and only what a client did is carried", () => {
  assert.deepEqual(EVENTS.map((one) => one.name), ["client.signed", "client.term", "client.request"]);
  assert.equal(kindCarrying("agreement.signed"), "client.signed");
  for (const event of ["notice.given", "renewal.requested", "early_end.approved"]) assert.equal(kindCarrying(event), "client.term");
  for (const event of ["question.received", "change.requested", "request.withdrawn"]) assert.equal(kindCarrying(event), "client.request");
  for (const event of ["agreement.revised", "change.proposed", "payment.recorded"]) assert.equal(kindCarrying(event), undefined);
  for (const one of EVENTS) assert.deepEqual(Object.keys(one), ["name", "description", "delivery", "inputSchema", "payloadSchema"]);
});

test("a subscription starts only once its address echoes the challenge, and renewing it asks nothing again", async () => {
  const { events, kept, posted, clock } = setup();
  const made = await events.subscribe(params, "sam", "g1");
  assert.match(made.id, /^sub_[0-9a-f]{32}$/);
  assert.deepEqual({ ...made, id: "" }, { id: "", refreshBefore: "2027-01-21T18:00:00.000Z", cursor: null, truncated: false });
  assert.equal(posted.length, 1);
  assert.equal(posted[0]!.sub, made.id);
  assert.equal(posted[0]!.body.type, "verification");
  assert.equal(kept.get(made.id)!.grant, "g1");

  clock.t += 86_400_000;
  const again = await events.subscribe({ ...params, ttlMs: 3_600_000 }, "sam", "g2");
  assert.equal(again.id, made.id);
  assert.equal(again.refreshBefore, "2026-12-23T19:00:00.000Z");
  assert.equal(kept.get(made.id)!.grant, "g2");
  assert.equal(posted.length, 1);
  // A new secret, or one that ran out, is confirmed again.
  await events.subscribe({ ...params, delivery: { ...params.delivery, secret: "whsec_" + Buffer.alloc(24, 9).toString("base64") } }, "sam", "g2");
  assert.equal(posted.length, 2);
  clock.t += 40 * 86_400_000;
  await events.subscribe({ ...params, delivery: { ...params.delivery, secret: "whsec_" + Buffer.alloc(24, 9).toString("base64") } }, "sam", "g2");
  assert.equal(posted.length, 3);

  // Another account, event or agreement is another subscription.
  const ids = [made.id, (await events.subscribe(params, "ann", "g3")).id, (await events.subscribe({ ...params, name: "client.request" }, "sam", "g2")).id,
    (await events.subscribe({ ...params, arguments: { document_id: `https://yesdoc.app/d/${docId}` } }, "sam", "g2")).id];
  assert.equal(new Set(ids).size, 4);
  assert.equal(kept.get(ids[3]!)!.docId, docId);

  const { secret: _secret, ...address } = params.delivery;
  assert.deepEqual(await events.unsubscribe({ ...params, delivery: address }, "sam"), {});
  assert.deepEqual(await events.unsubscribe({ ...params, delivery: address }, "sam"), {});
  assert.deepEqual([kept.has(ids[0]!), kept.has(ids[1]!)], [false, true]);
});

test("nothing is kept for an address that doesn't answer, a person who hasn't confirmed, or someone else's agreement", async () => {
  const fail = (name: string) => Object.assign(new Error("x"), { name });
  for (const [answer, reason] of [[() => ({ challenge: "guess" }), "challenge_failed"], [() => ({}), "challenge_failed"], [() => 500, "http_error"], [() => 302, "http_error"], [() => fail("TimeoutError"), "timeout"], [() => fail("Error"), "unreachable"]] as const) {
    const { events, kept } = setup(answer);
    assert.deepEqual(await refusal(events.subscribe(params, "sam", "g1")), [-32015, reason]);
    assert.equal(kept.size, 0);
  }
  const { events, kept, posted } = setup();
  assert.deepEqual(await refusal(events.subscribe(params, "guest", "g1")), [-32024]);
  assert.deepEqual(await refusal(events.subscribe(params, "sam")), [-32024]);
  for (const wrong of [
    { name: "agreement.signed" },
    { arguments: { document_id: docId, who: "Sam" } },
    { arguments: { document_id: "x" } },
    { arguments: { document_id: "e".repeat(22) } },
    { ttlMs: -1 },
    { delivery: { ...params.delivery, mode: "poll" } },
    { delivery: { ...params.delivery, secret: "whsec_c2hvcnQ=" } },
    { delivery: { ...params.delivery, url: "http://hooks.assistant.dev/" } },
  ]) assert.deepEqual(await refusal(events.subscribe({ ...params, ...wrong }, "sam", "g1")), [-32602], JSON.stringify(wrong));
  assert.deepEqual([kept.size, posted.length], [0, 0]);
});

test("an account can't pile up subscriptions or have many addresses tried", async () => {
  const at = (n: number) => ({ ...params, delivery: { ...params.delivery, url: `${url}/${n}` } });
  const { events, clock } = setup();
  for (let n = 0; n < CHECKS_PER_HOUR; n++) await events.subscribe(at(n), "sam", "g1");
  assert.deepEqual(await refusal(events.subscribe(at(100), "sam", "g1")), [-32025]);
  clock.t += 3_600_001;
  for (let n = CHECKS_PER_HOUR; n < MOST_SUBS; n++) await events.subscribe(at(n), "sam", "g1");
  assert.deepEqual(await refusal(events.subscribe(at(101), "sam", "g1")), [-32025]);
  await events.subscribe(at(0), "sam", "g1");
});

test("a callback is a named public https host, and the connection refuses a private address behind a public name", async () => {
  assert.equal(callbackUrl(url), url);
  for (const bad of ["http://a.dev/", "https://127.0.0.1/", "https://2130706433/", "https://[::1]/", "https://localhost/", "https://a.dev:8443/", "https://me:pw@a.dev/", "ftp://a.dev/", "nonsense", "https://a.dev/" + "x".repeat(2048), undefined])
    assert.equal(callbackUrl(bad), undefined, String(bad));
  assert.equal(secretKey(secret)?.length, 32);
  for (const bad of ["whsec_", "whsec_c2hvcnQ=", secret.slice(6), "whsec_" + Buffer.alloc(65).toString("base64"), 5]) assert.equal(secretKey(bad), undefined, String(bad));

  const answering = (...addresses: string[]) => publicOnly(((_host: string, _options: unknown, done: (error: null, found: unknown) => void) => done(null, addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })))) as unknown as typeof lookup);
  const to = { url, secret, sub: "sub_1" };
  for (const found of [["10.0.0.8"], ["93.184.215.14", "127.0.0.1"], ["::ffff:169.254.169.254"], []])
    await assert.rejects(postSigned(to, "msg_1", "{}", { lookup: answering(...found) }), /not at a public address/, found.join());
  await new Promise<void>((done) => answering("93.184.215.14")("a.dev", { all: true }, (error, found) => {
    assert.equal(error, null);
    assert.deepEqual(found, [{ address: "93.184.215.14", family: 4 }]);
    done();
  }));
});

test("a post is signed as Standard Webhooks over its id, time and body", async (t) => {
  const https = (await import("node:https")).default;
  const { EventEmitter } = await import("node:events");
  let sent: { url: string; options: any; body: string } | undefined;
  t.mock.method(https, "request", ((to: string, options: any, then: (response: any) => void) => Object.assign(new EventEmitter(), {
    end(body: string) {
      sent = { url: to, options, body };
      const response = Object.assign(new EventEmitter(), { statusCode: 200, setEncoding() {}, destroy() {} });
      then(response);
      response.emit("data", '{"ok":');
      response.emit("data", "true}");
      response.emit("end");
    },
  })) as any);
  assert.deepEqual(await postSigned({ url, secret, sub: "sub_1" }, "yd_evt_1", '{"a":1}'), { status: 200, text: '{"ok":true}' });
  const { headers, lookup: guard } = sent!.options;
  assert.equal(typeof guard, "function");
  assert.ok(Math.abs(Number(headers["webhook-timestamp"]) - Date.now() / 1000) < 5);
  assert.equal(headers["webhook-signature"], "v1," + createHmac("sha256", Buffer.alloc(32, 7)).update(`yd_evt_1.${headers["webhook-timestamp"]}.{"a":1}`).digest("base64"));
  assert.deepEqual([headers["webhook-id"], headers["x-mcp-subscription-id"], sent!.body], ["yd_evt_1", "sub_1", '{"a":1}']);
});
