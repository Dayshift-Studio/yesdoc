// The Convex store, held to what the SQLite reference store is held to
// (packages/core/test/store.test.ts), with the functions run in-process by
// convex-test. Then a whole document through the signing service on it.

import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { getEventListeners } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { holdsDrafts } from "@yesdoc/demo/test/drafts-store.ts";
import { holdsDesk } from "@yesdoc/demo/test/desk-store.ts";
import { holdsProposalReservation } from "@yesdoc/demo/test/proposals-store.ts";
import { convexTest } from "convex-test";
import { getFunctionName } from "convex/server";

import { appendLog, canonical, fileSealKey, fingerprint, GENESIS, LogConflict, mailCodeSender, memoryMailer, nextLine, SigningService, VersionConflict } from "@yesdoc/core";
import { OWNER } from "@yesdoc/demo/src/accounts.ts";
import { createApp } from "@yesdoc/demo/src/app.ts";
import { joinPilot, pilotEntries, PILOT_LIMIT } from "@yesdoc/demo/src/pilot.ts";
import { sampleDoc } from "@yesdoc/demo/src/draft-form.ts";
import type { Proposal } from "@yesdoc/demo/src/proposals.ts";
import { holdsNotes } from "@yesdoc/demo/test/notes-store.ts";
import { holdsPlainReads } from "@yesdoc/demo/test/plain-reads-store.ts";
import { holdsGuestGrants, holdsOAuth } from "@yesdoc/demo/test/oauth-store.ts";
import { holdsUsualPrefs } from "@yesdoc/demo/test/usuals-store.ts";
import { verifyPdf } from "@yesdoc/verify";

import schema from "../convex/schema.ts";
import { convexCalls } from "../src/app.ts";
import { ConvexStore, oneRequest, type ConvexCalls } from "../src/convex-store.ts";
import { launchReport } from "../src/launch-report.ts";

const KEY = "a-store-key-of-24-characters-or-more";
process.env.YESDOC_STORE_KEY = KEY;

const modules = {
  "../convex/store.ts": () => import("../convex/store.ts"),
  // convex-test finds the functions folder by its _generated folder; these functions need nothing from it.
  "../convex/_generated/api.js": async () => ({}),
};
const convex = () => convexTest(schema, modules) as unknown as ConvexCalls;
const fresh = () => new ConvexStore(convex(), KEY);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

test("a stalled cloud write cannot hold up another request or be replayed on timeout", async (t) => {
  const order: string[] = [];
  const calls = convexCalls("http://127.0.0.1:3210", {
    timeoutMs: 100,
    fetch: async (_url, init) => {
      const signal = init?.signal;
      assert.ok(signal);
      const id = JSON.parse(String(init.body)).args[0].id;
      order.push(id);
      if (id === "slow") {
        return new Promise<Response>((_, reject) => {
          const guard = setTimeout(() => reject(new Error("Missing timeout")), 2000);
          t.after(() => clearTimeout(guard));
          signal.addEventListener("abort", () => {
            order.push("timeout");
            reject(signal.reason);
          }, { once: true });
        });
      }
      return Response.json({ status: "success", value: true });
    },
  });
  const drafts = new ConvexStore(calls, KEY).drafts();
  const save = (id: string) => oneRequest(() => drafts.tried(id, {}, "2026-12-11T17:00:00Z", 1));
  const slow = assert.rejects(save("slow"), { name: "TimeoutError" });
  assert.equal(await save("other"), true);
  await slow;
  assert.deepEqual(order, ["slow", "other", "timeout"]);
});

test("pilot enrollment is durable and concurrent claims for the last spot cannot overbook it", async () => {
  const backend = convex();
  const client = () => new ConvexStore(backend, KEY);
  const date = new Date("2026-12-11T17:00:00Z");
  for (let i = 1; i < PILOT_LIMIT; i++) await joinPilot(client(), "a" + i, "general", date);
  const [one, two] = await Promise.all(["left", "right"].map((who) => joinPilot(client(), who, "solo", date)));
  assert.deepEqual([one!.status, two!.status].sort(), ["pilot", "waitlist"]);
  const same = await joinPilot(client(), "a1", "business", new Date("2026-12-12T21:00:00Z"));
  assert.equal(same.status, "pilot");
  assert.equal(same.plan, "general");
  assert.equal(same.at, date.toISOString());
  const entries = await pilotEntries(client());
  assert.equal(entries.filter((row) => row.status === "pilot").length, PILOT_LIMIT);
  assert.equal(entries.length, PILOT_LIMIT + 1);
  assert.deepEqual(await client().docIndex().list(10), []);
});

test("the private pilot report counts Convex drafts and reviews only from signup onward", async () => {
  const store = fresh();
  const at = "2026-12-11T17:00:00.000Z";
  for (const owner of ["one", "two", "older"]) {
    await joinPilot(store, owner, "solo", new Date(at));
    const created = owner === "older" ? "2026-12-11T16:59:59.999Z" : at;
    await store.drafts().add({ id: owner, owner, at: created, input: { title: "Private draft" }, rev: 1, lit: [], answers: {} });
    if (owner !== "one") await store.proposals().add({
      owner, id: owner, at: created, input: sampleDoc("2026-12-11"), note: "Private note", kind: "new", status: "waiting",
    });
  }
  const { pilotActivation } = await launchReport(store, store.docIndex(), Date.parse(at) + 1000);
  assert.equal(pilotActivation.draftStartedOnly, 1);
  assert.equal(pilotActivation.awaitingReviewOnly, 1);
  assert.equal(pilotActivation.sent, 0);
  assert.doesNotMatch(JSON.stringify(pilotActivation), /Private|older/);
});

test("the store is closed to a caller without the key", async () => {
  const calls = convex();
  await assert.rejects(new ConvexStore(calls, "another-key-of-24-characters-or-more").readLog("d1"), /not open to you/);
  assert.throws(() => new ConvexStore(calls, "short"), /too short/);
  process.env.YESDOC_STORE_KEY = "";
  try {
    await assert.rejects(new ConvexStore(calls, KEY).readLog("d1"), /not open to you/);
  } finally {
    process.env.YESDOC_STORE_KEY = KEY;
  }
});

test("a version is stored once and never changed", async () => {
  const store = fresh();
  const frozen = { draftId: "d1", n: 1, totalCents: 100 };
  const version = { docId: "d1", n: 1, bytes: canonical(frozen), fingerprint: fingerprint(frozen) };
  await store.putVersion(version);
  await store.putVersion(version);
  assert.deepEqual(await store.getVersion("d1", 1), version);
  assert.equal(await store.getVersion("d1", 2), undefined);
  const other = { ...frozen, totalCents: 200 };
  await assert.rejects(store.putVersion({ docId: "d1", n: 1, bytes: canonical(other), fingerprint: fingerprint(other) }), VersionConflict);
  assert.deepEqual(await store.getVersion("d1", 1), version);
});

test("blobs are kept under their SHA-256, in pieces when they are large", async () => {
  const store = fresh();
  const bytes = new TextEncoder().encode("%PDF-1.7 pretend");
  const key = await store.putBlob(bytes);
  assert.equal(key, createHash("sha256").update(bytes).digest("hex"));
  assert.equal(await store.putBlob(bytes), key);
  assert.deepEqual(await store.getBlob(key), bytes);
  assert.equal(await store.getBlob(sha("nothing")), undefined);

  const large = new Uint8Array(randomBytes(1_300_000));
  const largeKey = await store.putBlob(large);
  assert.deepEqual(await store.getBlob(largeKey), large);
  const exact = new Uint8Array(randomBytes(512 * 1024));
  assert.deepEqual(await store.getBlob(await store.putBlob(exact)), exact);
  const empty = new Uint8Array();
  assert.deepEqual(await store.getBlob(await store.putBlob(empty)), empty);
});

test("the log chains each line to the one before, and keeps ids Convex would refuse as field names", async () => {
  const store = fresh();
  const at = new Date("2026-12-01T10:00:00Z");
  const first = await appendLog(store, "d1", { kind: "created", data: { by: "office@example.com", answers: { _odd: 1, $id: "x", "a.b": true } }, at });
  const second = await appendLog(store, "d1", { kind: "frozen", data: { n: 1, fingerprint: sha("v1") }, at });
  await appendLog(store, "d2", { kind: "created", at });
  assert.equal(first.prev, GENESIS);
  assert.equal(second.prev, first.hash);
  assert.equal(second.seq, 2);
  assert.deepEqual(await store.readLog("d1"), [first, second]);
  assert.deepEqual(await store.logHead("d1"), second);
  assert.equal(await store.logHead("d3"), undefined);
  assert.deepEqual(await store.readLog("d3"), []);
});

test("one request reads a log from Convex once, a write drops it, and stored bytes are read once", async () => {
  const calls = convex();
  const asked: string[] = [];
  const counted: ConvexCalls = {
    query: (fn, args) => (asked.push(getFunctionName(fn)), calls.query(fn, args)),
    mutation: (fn, args) => calls.mutation(fn, args),
  };
  const store = new ConvexStore(counted, KEY);
  const at = new Date("2026-12-01T10:00:00Z");
  const first = await appendLog(store, "d1", { kind: "created", at });
  await oneRequest(async () => {
    asked.length = 0;
    assert.deepEqual(await store.readLog("d1"), [first]);
    assert.deepEqual(await store.readLog("d1"), [first]);
    assert.deepEqual(await store.logHead("d1"), first);
    assert.equal(asked.filter((name) => name.endsWith("readLog")).length, 1);
    assert.equal(asked.filter((name) => name.endsWith("logHead")).length, 0);
    // A line added in the same request is seen by the next read.
    const second = await appendLog(store, "d1", { kind: "frozen", data: { n: 1, fingerprint: sha("v1") }, at });
    assert.deepEqual(await store.readLog("d1"), [first, second]);
  });
  // Outside a request, every read goes to Convex.
  asked.length = 0;
  await store.readLog("d1");
  await store.readLog("d1");
  assert.equal(asked.filter((name) => name.endsWith("readLog")).length, 2);

  // Bytes are found by their hash and never change: a second read, even by another store, is the same bytes.
  const bytes = new Uint8Array(randomBytes(1000));
  const sha256 = await new ConvexStore(calls, KEY).putBlob(bytes);
  asked.length = 0;
  const got = await store.getBlob(sha256);
  got![0] = got![0]! ^ 0xff;
  assert.deepEqual(await store.getBlob(sha256), bytes);
  assert.equal(asked.filter((name) => name.endsWith("getBlobPart")).length, 1);
});

test("a live draft's page waits until the draft moves, and is told at once when Convex can tell", async () => {
  const calls = convex();
  const draft = { id: "w".repeat(22), owner: "a1", rev: 1, input: { title: "Deck", parts: [] }, lit: [], answers: {}, at: "2026-12-03T10:00:00.000Z" };
  const drafts = new ConvexStore(calls, KEY).drafts();
  await drafts.add(draft);
  assert.equal(await drafts.rev!(draft.id), 1);
  assert.equal(await drafts.rev!("nope"), undefined);
  assert.equal(await drafts.waitForRev!("nope", 1, 2000), undefined);
  // Nothing moves: it answers with the same revision once the wait is up.
  assert.equal(await drafts.waitForRev!(draft.id, 1, 50), 1);
  // It moves while the page waits: answered with the new revision.
  const waiting = drafts.waitForRev!(draft.id, 1, 5000);
  await drafts.save(1, { ...draft, rev: 2 });
  assert.equal(await waiting, 2);
  // The page went away: the wait ends.
  const gone = new AbortController();
  const left = drafts.waitForRev!(draft.id, 2, 5000, gone.signal);
  gone.abort();
  assert.equal(await left, 2);

  // Where Convex tells of changes, the answer comes from that, not from the next look.
  let tell: ((value: unknown) => void) | undefined;
  let stopped = false;
  const told = new ConvexStore({ ...calls, onUpdate: (_fn, _args, then) => ((tell = then), () => (stopped = true)) }, KEY).drafts();
  const quick = told.waitForRev!(draft.id, 2, 5000);
  const startedAt = Date.now();
  tell!(3);
  assert.equal(await quick, 3);
  assert.ok(Date.now() - startedAt < 500);
  assert.equal(stopped, true);
});

test("a synchronous draft notification, a closed socket and an abandoned wait leave no polling or abort handlers", async () => {
  const controller = new AbortController();
  let queries = 0, subscriptions = 0, stops = 0;
  const calls = {
    ...convex(),
    query: async () => { queries++; return 4; },
    onUpdate: (_fn, _args, then) => {
      subscriptions++;
      then(3);
      return () => { stops++; throw new Error("already closed"); };
    },
  } satisfies ConvexCalls;
  const drafts = new ConvexStore(calls, KEY).drafts();
  assert.equal(await drafts.waitForRev!("d", 2, 5000, controller.signal), 3);
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  controller.abort();
  assert.equal(await drafts.waitForRev!("d", 2, 5000, controller.signal), 2);
  assert.deepEqual({ queries, subscriptions, stops }, { queries: 0, subscriptions: 1, stops: 1 });
  const offline = new ConvexStore({ ...calls, onUpdate: () => { throw new Error("offline"); } }, KEY).drafts();
  assert.equal(await offline.waitForRev!("d", 2, 5000), 4);
  assert.equal(queries, 1);
});

test("an append on a stale head is refused, and of two racing appends one wins", async () => {
  const store = fresh();
  const first = await appendLog(store, "d1", { kind: "created" });
  const a = nextLine("d1", first, { kind: "signed" });
  const b = nextLine("d1", first, { kind: "declined" });
  const results = await Promise.allSettled([store.appendEvent("d1", a, first.hash), store.appendEvent("d1", b, first.hash)]);
  assert.deepEqual(results.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
  const lost = results.find((result) => result.status === "rejected") as PromiseRejectedResult;
  assert.ok(lost.reason instanceof LogConflict);
  assert.equal((await store.readLog("d1")).length, 2);
});

const challenge = (id: string, code: string, expiresAt = 10_000) => ({ id, docId: "d1", n: 1, fingerprint: sha("v1"), to: "sam@example.com", codeHash: sha(code), expiresAt, maxTries: 5 });

test("a failed Convex commit leaves the log, seal and checked code available for retry", async () => {
  const store = fresh();
  const at = new Date(1000);
  const first = await appendLog(store, "d1", { kind: "sent", at });
  const version = { docId: "d1", n: 1, bytes: "frozen bytes", fingerprint: sha("v1") };
  const frozen = nextLine("d1", first, { kind: "frozen", at, data: { n: 1 } });
  assert.ok(await store.commitEvent(frozen, { version }));
  assert.deepEqual(await store.getVersion("d1", 1), version);
  await assert.rejects(store.commitEvent(frozen, { version: { ...version, n: 2 } }), LogConflict);
  assert.equal(await store.getVersion("d1", 2), undefined);

  const code = challenge("c1", "123456");
  const consume = { id: code.id, codeHash: code.codeHash };
  await store.createChallenge(code);
  assert.ok((await store.consumeChallenge(code.id, code.codeHash, at.getTime(), true)).ok);
  const seal = { sha256: sha("sealed"), docId: "d1", n: 1, sealedAt: at.toISOString() };
  await store.recordSeal(seal);
  const signed = nextLine("d1", frozen, { kind: "signed", at });
  // A seal collision is detected after the mutation starts consuming the code.
  await assert.rejects(store.commitEvent(signed, { seal, consume }), /already recorded/);
  assert.deepEqual(await store.logHead("d1"), frozen);
  const freshSeal = { ...seal, sha256: sha("new seal") };
  assert.ok(await store.commitEvent(signed, { seal: freshSeal, consume }));
  assert.deepEqual(await store.findSealByHash(freshSeal.sha256), freshSeal);
  assert.deepEqual(await store.consumeChallenge(code.id, code.codeHash, at.getTime()), { ok: false, reason: "used" });
});

test("a code works once, locks after its tries, and expires", async () => {
  const store = fresh();
  await store.createChallenge(challenge("c1", "123456"));
  const used = await store.consumeChallenge("c1", sha("123456"), 1000);
  assert.deepEqual(used, { ok: true, challenge: { ...challenge("c1", "123456"), tries: 0 } });
  assert.deepEqual(await store.consumeChallenge("c1", sha("123456"), 1001), { ok: false, reason: "used" });
  assert.deepEqual(await store.consumeChallenge("nope", sha("123456"), 1001), { ok: false, reason: "missing" });
  await assert.rejects(store.createChallenge(challenge("c1", "654321")));

  await store.createChallenge(challenge("c2", "123456"));
  for (let left = 4; left >= 0; left--) assert.deepEqual(await store.consumeChallenge("c2", sha("000000"), 1000), { ok: false, reason: "wrong", triesLeft: left });
  assert.deepEqual(await store.consumeChallenge("c2", sha("123456"), 1000), { ok: false, reason: "locked" });

  await store.createChallenge(challenge("c3", "123456", 5000));
  assert.deepEqual(await store.consumeChallenge("c3", sha("123456"), 5000), { ok: false, reason: "expired" });

  await store.createChallenge(challenge("c4", "123456"));
  const race = await Promise.all([store.consumeChallenge("c4", sha("123456"), 1000), store.consumeChallenge("c4", sha("123456"), 1000)]);
  assert.deepEqual(race.map((result) => result.ok).sort(), [false, true]);
});

test("a sealed PDF is found by its hash", async () => {
  const store = fresh();
  const seal = { sha256: sha("sealed"), docId: "d1", n: 2, sealedAt: "2026-12-01T10:05:00.000Z" };
  await store.recordSeal(seal);
  assert.deepEqual(await store.findSealByHash(seal.sha256), seal);
  assert.equal(await store.findSealByHash(sha("other")), undefined);
});

// The next two mirror apps/demo/test/stores.test.ts, which holds the memory and SQLite versions to the same behaviour.

test("accounts are one per address, and a sign-in link works once", async () => {
  const accounts = fresh().accounts();
  const dana = await accounts.ensure({ id: "a1", email: "dana@example.com", createdAt: "2026-12-01T00:00:00.000Z" });
  assert.equal(dana.id, "a1");
  assert.equal((await accounts.ensure({ id: "a2", email: "dana@example.com", createdAt: "2026-12-02T00:00:00.000Z" })).id, "a1");
  assert.deepEqual(await accounts.get("a1"), { id: "a1", email: "dana@example.com", createdAt: "2026-12-01T00:00:00.000Z" });
  assert.equal(await accounts.get("a2"), undefined);

  // A guest joins another account once; its waiting proposals and drafts go with it.
  await accounts.ensure({ id: "g1", email: "guest:g1", createdAt: "2026-12-01T00:00:00.000Z" });
  assert.equal(await accounts.mergeGuest("a1", "g1"), false);
  assert.equal(await accounts.mergeGuest("g1", "a1"), true);
  assert.equal(await accounts.mergeGuest("g1", "a2"), false);
  assert.equal((await accounts.get("g1"))?.mergedInto, "a1");

  await accounts.putLink({ hash: "h1", email: "dana@example.com", createdAt: "2026-12-01T10:00:00.000Z", expiresAt: "2026-12-01T10:15:00.000Z" });
  await accounts.putLink({ hash: "h2", email: "lee@example.com", createdAt: "2026-12-01T10:05:00.000Z", expiresAt: "2026-12-01T10:20:00.000Z" });
  assert.equal(await accounts.peekLink("h1", "2026-12-01T10:01:00.000Z"), "dana@example.com");
  assert.equal(await accounts.useLink("h1", "2026-12-01T10:16:00.000Z"), undefined);
  assert.equal(await accounts.useLink("h1", "2026-12-01T10:01:00.000Z"), "dana@example.com");
  assert.equal(await accounts.useLink("h1", "2026-12-01T10:02:00.000Z"), undefined);
  assert.equal(await accounts.peekLink("h1", "2026-12-01T10:02:00.000Z"), undefined);
  assert.equal(await accounts.useLink("nope", "2026-12-01T10:02:00.000Z"), undefined);
  assert.equal(await accounts.countLinksSince("2026-12-01T09:00:00.000Z"), 2);
  assert.equal(await accounts.countLinksSince("2026-12-01T09:00:00.000Z", "lee@example.com"), 1);
  assert.equal(await accounts.countLinksSince("2026-12-01T10:03:00.000Z"), 1);
  // Two sign-ins at once with one link: one gets in.
  const race = await Promise.all([accounts.useLink("h2", "2026-12-01T10:06:00.000Z"), accounts.useLink("h2", "2026-12-01T10:06:00.000Z")]);
  assert.deepEqual(race.filter(Boolean), ["lee@example.com"]);
  // A code tries the newest email still open for its address; five wrong ones use that email up.
  await accounts.putLink({ hash: "c1", email: "kim@example.com", createdAt: "2026-12-01T11:00:00.000Z", expiresAt: "2026-12-01T11:15:00.000Z", code: "old" });
  await accounts.putLink({ hash: "c2", email: "kim@example.com", createdAt: "2026-12-01T11:01:00.000Z", expiresAt: "2026-12-01T11:16:00.000Z", code: "new" });
  assert.equal(await accounts.useCode("kim@example.com", "old", "2026-12-01T11:02:00.000Z"), false);
  assert.equal(await accounts.useCode("lee@example.com", "new", "2026-12-01T11:02:00.000Z"), false);
  assert.equal(await accounts.useCode("kim@example.com", "new", "2026-12-01T11:20:00.000Z"), false);
  assert.equal(await accounts.useCode("kim@example.com", "new", "2026-12-01T11:02:00.000Z"), true);
  assert.equal(await accounts.useCode("kim@example.com", "new", "2026-12-01T11:02:00.000Z"), false);
  assert.equal(await accounts.useLink("c2", "2026-12-01T11:02:00.000Z"), undefined);
  await accounts.putLink({ hash: "c3", email: "ash@example.com", createdAt: "2026-12-01T12:00:00.000Z", expiresAt: "2026-12-01T12:15:00.000Z", code: "right" });
  for (let i = 0; i < 5; i += 1) assert.equal(await accounts.useCode("ash@example.com", "wrong", "2026-12-01T12:01:00.000Z"), false);
  assert.equal(await accounts.useCode("ash@example.com", "right", "2026-12-01T12:01:00.000Z"), false);
});

test("documents and proposals are listed per business, and waiting sends are kept", async () => {
  const store = fresh();
  const docs = store.docIndex();
  await docs.add("d1", "2026-12-01T00:00:00.000Z");
  await docs.add("d2", "2026-12-01T00:00:01.000Z", "a1");
  await docs.add("d3", "2026-12-01T00:00:02.000Z", "a1");
  await docs.add("d3", "2026-12-01T00:00:09.000Z", "a2");
  await docs.recordDelivery("d2", { rev: 1, attempted: ["a","b"], failed: ["b"], acceptedAt: "2026-12-01" });
  await docs.recordDelivery("d2", { returned: true });
  await docs.recordDelivery("d2", { rev: 1, attempted: ["b"], failed: [] });
  assert.deepEqual(await docs.delivery("d2"), {rev: 1, failed: [], acceptedAt:"2026-12-01", returned:true});
  assert.deepEqual(await docs.list(10, "a1"), ["d3", "d2"]);
  assert.deepEqual(await docs.list(1, "a1"), ["d3"]);
  assert.deepEqual(await docs.list(10, OWNER), ["d1"]);
  assert.deepEqual(await docs.list(10), ["d3", "d2", "d1"]);
  assert.deepEqual([await docs.ownerOf("d1"), await docs.ownerOf("d2"), await docs.ownerOf("nope")], [OWNER, "a1", undefined]);
  // How many one business sent lately, capped: what keeps a taken-over account from mass sending.
  assert.equal(await docs.countSince("a1", "2026-12-01T00:00:00.500Z", 10), 2);
  assert.equal(await docs.countSince("a1", "2026-12-01T00:00:01.500Z", 10), 1);
  assert.equal(await docs.countSince("a1", "2026-12-01T00:00:00.500Z", 1), 1);
  assert.equal(await docs.countSince("a2", "2026-11-01T00:00:00.000Z", 10), 0);

  const proposals = store.proposals();
  const input = sampleDoc("2026-12-01");
  const proposal = (id: string, owner?: string): Proposal => ({ id, ...(owner ? { owner } : {}), kind: "new", input, note: "", at: `2026-12-01T00:00:0${id.slice(1)}.000Z`, status: "waiting" });
  await proposals.add(proposal("p1"));
  await proposals.add(proposal("p2", "a1"));
  await proposals.add({ ...proposal("p3", "a1"), kind: "revise", docId: "d2", baseRev: 1, note: "Added a line" });
  assert.deepEqual((await proposals.waiting(10, OWNER)).map((p) => p.id), ["p1"]);
  assert.deepEqual((await proposals.waiting(10, "a1")).map((p) => p.id), ["p3", "p2"]);
  assert.deepEqual(await proposals.get("p1"), proposal("p1"));
  assert.deepEqual(await proposals.get("p3"), { ...proposal("p3", "a1"), kind: "revise", docId: "d2", baseRev: 1, note: "Added a line" });
  assert.equal(await proposals.get("nope"), undefined);
  assert.equal(await proposals.settle("p2", "sent", "d9"), true);
  assert.equal(await proposals.settle("p2", "dismissed"), false);
  assert.equal((await proposals.get("p2"))!.sentDocId, "d9");
  assert.deepEqual((await proposals.waiting(10, "a1")).map((p) => p.id), ["p3"]);
  await proposals.add({ ...proposal("p4", "g1"), at: "2026-12-01T00:00:09.000Z" });
  await proposals.reown("g1", "a1");
  assert.deepEqual((await proposals.waiting(10, "a1")).map((p) => p.id), ["p4", "p3"]);
  assert.equal((await proposals.get("p4"))?.owner, "a1");
  assert.equal((await proposals.get("p2"))?.status, "sent");

  await holdsDrafts(store.drafts());
  await holdsProposalReservation(proposals);

  const sends = store.waitingSends();
  const send = { statusHash: sha("s"), confirmHash: sha("c"), input: JSON.stringify(input), senderEmail: "dana@example.com", createdAt: "2026-12-01T10:00:00.000Z", expiresAt: "2026-12-03T10:00:00.000Z" };
  await sends.add(send);
  await sends.add({ ...send, statusHash: sha("s2"), confirmHash: sha("c2"), senderEmail: "lee@example.com", createdAt: "2026-12-01T10:30:00.000Z", expiresAt: "2026-12-03T10:30:00.000Z" });
  assert.deepEqual(await sends.byStatus(sha("s")), send);
  assert.deepEqual(await sends.byConfirm(sha("c")), send);
  assert.equal(await sends.byConfirm(sha("s")), undefined);
  assert.equal(await sends.countSince("2026-12-01T09:00:00.000Z"), 2);
  assert.equal(await sends.countSince("2026-12-01T09:00:00.000Z", "dana@example.com"), 1);
  assert.equal(await sends.countSince("2026-12-01T10:15:00.000Z", "dana@example.com"), 0);
  assert.equal(await sends.sent(sha("c"), "d1"), true);
  assert.equal(await sends.sent(sha("c"), "d2"), false);
  assert.equal(await sends.claimMail(sha("c"), "10:00", "10:05"), true);
  assert.equal(await sends.claimMail(sha("c"), "10:01", "10:06"), false);
  assert.equal(await sends.claimMail(sha("c"), "10:06", "10:11"), true);
  await sends.recordMail(sha("c"), "10:05", true);
  assert.equal((await sends.byStatus(sha("s")))!.mailed, undefined);
  await sends.recordMail(sha("c"), "10:11", false);
  assert.equal((await sends.byStatus(sha("s")))!.mailed, false);
  assert.equal((await sends.byStatus(sha("s")))!.docId, "d1");
  // A send that ran out is forgotten, unless it became a document.
  await sends.clear("2026-12-04T00:00:00.000Z");
  assert.equal((await sends.byStatus(sha("s")))!.docId, "d1");
  assert.equal(await sends.byStatus(sha("s2")), undefined);
});

test("a plain read is kept once per wording, and a second write keeps the first", () => holdsPlainReads(fresh().plainReads()));

test("notes a reader's assistant left are started under a cap, kept, replaced and forgotten", () => holdsNotes(fresh().readerNotes()));


test("OAuth codes and refresh tokens work once, and a grant ends for its own business only", () => holdsOAuth(fresh().oauth()));
test("only the adopting account can see and revoke a guest grant", () => {
  const store = fresh();
  return holdsGuestGrants(store.accounts(), store.oauth());
});

test("a whole document on Convex: sent, answered, signed and sealed", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "yesdoc-cloud-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const store = fresh();
  const service = new SigningService({ store, sealKey: fileSealKey({ dir: home }), demo: true, verifyUrl: "https://yesdoc.dev/check" });
  const { docId } = await service.create(sampleDoc("2026-12-01"));
  const answers = { group: { Package: "pkg-premium" }, choice: { "open-house": "no" }, field: { "list-date": "2026-12-10", keys: 2 }, ack: { "ack-costs": true } };
  const { n } = await service.freeze(docId, 1, answers);
  const { challengeId, demoCode } = await service.requestCode(docId, n);
  await service.sign(docId, { challengeId, code: demoCode!, typedName: "Sam Rivera", mark: [[[10, 10], [200, 120], [400, 40]]], agree: true, client: {} });
  const state = await service.state(docId);
  assert.equal(state.status, "signed");
  assert.equal((await verifyPdf(await service.sealedPdf(docId))).status, "intact");
  assert.equal((await service.audit(docId)).check.ok, true);
  const { totals } = await store.usage();
  assert.equal(totals.agreements, 1);
  assert.equal(totals.paid, 0);
  assert.ok(totals.bytes > 0);
});

test("the person's choices about usuals: one record per usual, per business", async () => {
  await holdsUsualPrefs(fresh().usualPrefs());
});

test("a person's desk for their own agent is kept the same way", () => holdsDesk(fresh().desk()));

test("usage counts committed seals by purpose and unique stored bytes, never a replay, listing or download", async () => {
  const store = fresh();
  const bytes = new Uint8Array(600_000);
  const id = await store.putBlob(bytes);
  await store.putBlob(bytes);
  await store.getBlob(id);
  for (const [n, kind] of ["signature", "signed", "signed", "invoice.sent", "step.paid"].entries()) {
    const docId = "usage-" + n;
    const line = nextLine(docId, undefined, { kind, data: n === 2 ? { change: 1 } : {} });
    const seal = { docId, n: 1, sha256: sha(docId), sealedAt: line.at, ...(n === 2 ? { final: true } : {}) };
    assert.ok(await store.commitEvent(line, { seal }));
    await assert.rejects(store.commitEvent(line, { seal }), LogConflict);
  }
  const { totals } = await store.usage();
  assert.deepEqual(totals, { bytes: 600_000, fileBytes: 0, agreements: 1, changes: 1, interim: 1, invoices: 1, receipts: 1, paid: 1 });
});

test("usage roster lists the newest account first and hides guests and merge aliases", async () => {
  const accounts = fresh().accounts();
  for (const [i, email] of ["jan@example.test", "deb@example.test", "guest:anon"].entries())
    await accounts.ensure({ email, id: "a" + i, createdAt: new Date(i * 1000).toISOString() });
  assert.deepEqual((await accounts.recentVerified!(1)).map(x => x.id), ["a1"]);
});

test("paid seal allowance is reserved across hosts and counts retries even if no document was committed", async () => {
  const db = convex(), a = new ConvexStore(db, KEY), b = new ConvexStore(db, KEY);
  const start = new Date().toISOString().slice(0, 10);
  const doc = (docId: string) => ({ docId, head: GENESIS });
  const [first, other] = await Promise.all([a.reserveSeal(start, 1, doc("a")), b.reserveSeal(start, 1, doc("b"))]);
  assert.equal([first, other].filter(Boolean).length, 1);
  const slot = (first ?? other)!;
  assert.notEqual(typeof slot, "string");
  assert.ok(typeof slot === "object");
  assert.deepEqual(await b.sealTerm(start), { attempted: 1, returned: 0, errors: 0 });
  await b.finishSeal(slot.id, true);
  await b.finishSeal(slot.id, true);
  assert.equal(await a.reserveSeal(start, 1, doc("c")), null);
  const second = (await a.reserveSeal(start, null, doc("c")))!;
  assert.ok(typeof second === "object");
  await b.finishSeal(second.id, false);
  assert.deepEqual(await b.sealTerm(start), { attempted: 2, returned: 1, errors: 1 });
  await assert.rejects(a.reserveSeal("2000-01-01", 1000, doc("d")), /period/);
  await assert.rejects(new ConvexStore(db, "different-long-key-does-not-match").sealTerm(start), /not open/);
});

test("paid seal reservations reject overlapping periods, a stale head and a duplicate before commit", async () => {
  const store = fresh();
  const start = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const doc = { docId:"contract", head:GENESIS };
  const slot = (await store.reserveSeal(start, 1000, doc))!;
  assert.ok(typeof slot === "object");
  await store.finishSeal(slot.id, true);
  await assert.rejects(store.reserveSeal(yesterday, 1000, { ...doc, docId:"other" }), /overlap/i);
  assert.equal(await store.reserveSeal(start, 1000, doc), "changed");
  const line = nextLine(doc.docId, undefined, { kind:"signed", data:{} });
  await store.commitEvent(line, { seal: { sha256:sha("final"), docId:doc.docId, n:1, sealedAt:line.at, final:true } });
  assert.equal(await store.reserveSeal(start, 1000, doc), "changed");
  assert.ok(await store.reserveSeal(start, 1000, { ...doc, head:line.hash }));
  assert.equal((await store.sealTerm(start)).attempted, 2);
});

test("paid seal meter counts provider operations, including a signing failure, and stops before an automatic upgrade", async () => {
  const { meterKey } = await import("../src/sealing.ts");
  const store = fresh(), start = new Date().toISOString().slice(0, 10);
  const messages: string[] = [];
  let operations = 0;
  const key = meterKey({ identity: async () => ({
    certificateChainPem: ["fake"],
    sign: async (data: Uint8Array) => {
      operations++;
      if (operations === 3) throw new Error("provider timeout");
      return data;
    },
  }) }, store, { start, limit: 5 }, async text => { messages.push(text); });
  const signer = await key.identity();
  await assert.rejects(signer.sign!(new Uint8Array()), /revision/);
  assert.equal((await store.sealTerm(start)).attempted, 0);
  for (let n = 1; n <= 5; n++) {
    const call = (await key.identity({ docId:String(n), head:GENESIS })).sign!(new Uint8Array([n]));
    if (n === 3) await assert.rejects(call, /provider timeout/);
    else assert.equal((await call)[0], n);
  }
  await assert.rejects((await key.identity({ docId:"6", head:GENESIS })).sign!(new Uint8Array()), /try again/i);
  assert.equal(operations, 5);
  assert.deepEqual(await store.sealTerm(start), { attempted: 5, returned: 4, errors: 1 });
  assert.equal(messages.length, 2);
  assert.match(messages[0]!, /4 of 5/);
});

test("paid seal eligibility follows the host's actual owner, never pilot interest or a missing owner", async () => {
  const { sealPolicy } = await import("../src/sealing.ts");
  const store = fresh(), docs = store.docIndex();
  await docs.add("first", new Date().toISOString(), "free");
  await docs.add("second", new Date().toISOString(), "paid");
  await joinPilot(store, "free", "business", new Date());
  const env = {YESDOC_FINAL_SEAL_START:"2026-12-01", YESDOC_FINAL_SEAL_LIMIT:"1000", YESDOC_FINAL_SEAL_ACCOUNTS:"paid"};
  const policy = sealPolicy(env, docs)!;
  assert.equal(await policy.useFinalSeal("first"), false);
  assert.equal(await policy.useFinalSeal("second"), true);
  assert.equal(await policy.useFinalSeal("missing"), false);
  assert.equal(sealPolicy({}, docs), undefined);
  assert.equal(sealPolicy({...env, YESDOC_FINAL_SEAL_LIMIT: "60000"}, docs)!.period.limit, 60000);
  for (const limit of ["oops", "0", "0.5", "-1", "1000USD"])
    assert.throws(() => sealPolicy({...env, YESDOC_FINAL_SEAL_LIMIT: limit}, docs));
  assert.throws(() => sealPolicy({...env, YESDOC_FINAL_SEAL_START:"2026-02-30"}, docs));
});

test("provider handoffs can recheck another worker's update without sharing request caches between stores", async () => {
  const backend = convex();
  const page = new ConvexStore(backend, KEY);
  const writer = new ConvexStore(backend, KEY);
  const other = fresh();
  const at = new Date("2026-12-10T19:00:00Z");
  const first = await appendLog(page, "same-id", { kind: "first", at });
  const unrelated = await appendLog(other, "same-id", { kind: "unrelated", at });
  await oneRequest(async () => {
    assert.deepEqual(await page.readLog("same-id"), [first]);
    assert.deepEqual(await other.readLog("same-id"), [unrelated]);
    assert.deepEqual(await other.logHead("same-id"), unrelated);
    const next = await oneRequest(() => appendLog(writer, "same-id", { kind: "changed", at }));
    assert.deepEqual(await page.logHead("same-id"), first);
    assert.deepEqual(await page.logHead("same-id", { fresh: true }), next);
    assert.deepEqual(await page.readLog("same-id"), [first, next]);
    assert.deepEqual(await other.readLog("same-id"), [unrelated]);
  });
});

test("an in-flight cloud invitation stops before emailing a signer removed by another request", async t => {
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-cloud-mail-"));
  const server = createServer();
  t.after(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const publicUrl = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const backend = convex();
  const store = new ConvexStore(backend, KEY);
  const mailer = memoryMailer(), from = "Office <office@example.test>";
  const now = () => new Date("2026-12-01T18:00:00Z");
  const signing = { now, sealKey: fileSealKey({ dir }), sender: mailCodeSender(mailer, { from }) };
  const service = new SigningService({ store, ...signing });
  const editor = new SigningService({ store: new ConvexStore(backend, KEY), ...signing });
  const app = createApp({ service, store, docs: store.docIndex(), businessKey: KEY, demo: false, publicUrl, links: { mailer, from }, now });
  server.on("request", (req, res) => void oneRequest(() => app(req, res)));
  const post = (path: string, fields: Record<string, string>, cookie = "") =>
    fetch(publicUrl + path, { method: "POST", redirect: "manual", headers: { cookie }, body: new URLSearchParams(fields) });
  const login = await post("/business/signin", { key: KEY });
  assert.equal(login.status, 303);
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const input = sampleDoc("2026-12-01");
  input.signers.push({ id: "second", name: "Ron Webb", email: "ron@example.test" });
  const send = mailer.send.bind(mailer);
  mailer.send = async letter => {
    await send(letter);
    if (mailer.sent.length === 1) {
      const id = /\/d\/([\w-]{22})/.exec(letter.text)![1]!;
      await oneRequest(() => editor.revise(id, { ...input, signers: input.signers.slice(0, 1) }, "Only one signer"));
    }
  };
  const sent = await post("/business/new", { json: JSON.stringify(input), send: "1" }, cookie);
  assert.equal(sent.status, 303);
  const id = /\/d\/([\w-]{22})/.exec(sent.headers.get("location")!)![1]!;
  assert.equal((await service.state(id)).rev, 2);
  assert.deepEqual(mailer.sent.map(letter => letter.to), [input.signers[0]!.email]);
});
