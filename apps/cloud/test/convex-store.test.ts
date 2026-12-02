// The Convex store, held to what the SQLite reference store is held to
// (packages/core/test/store.test.ts), with the functions run in-process by
// convex-test. Then a whole document through the signing service on it.

import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { convexTest } from "convex-test";

import { appendLog, canonical, fileSealKey, fingerprint, GENESIS, LogConflict, nextLine, SigningService, VersionConflict } from "@yesdoc/core";
import { sampleDoc } from "@yesdoc/demo/src/draft-form.ts";
import { verifyPdf } from "@yesdoc/verify";

import schema from "../convex/schema.ts";
import { ConvexStore, type ConvexCalls } from "../src/convex-store.ts";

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

test("the host's lists: documents, proposals and waiting sends", async () => {
  const store = fresh();
  const docs = store.docIndex();
  await docs.add("d1", "2026-12-01T10:00:00.000Z");
  await docs.add("d2", "2026-12-01T11:00:00.000Z");
  await docs.add("d1", "2026-12-01T12:00:00.000Z");
  assert.deepEqual(await docs.list(10), ["d2", "d1"]);
  assert.deepEqual(await docs.list(1), ["d2"]);

  const proposals = store.proposals();
  const input = sampleDoc("2026-12-01");
  await proposals.add({ id: "p1", kind: "new", input, note: "", at: "2026-12-01T10:00:00.000Z", status: "waiting" });
  await proposals.add({ id: "p2", kind: "revise", docId: "d1", baseRev: 1, input, note: "Added a line", at: "2026-12-01T11:00:00.000Z", status: "waiting" });
  assert.deepEqual((await proposals.waiting(10)).map((proposal) => proposal.id), ["p2", "p1"]);
  assert.deepEqual(await proposals.get("p2"), { id: "p2", kind: "revise", docId: "d1", baseRev: 1, input, note: "Added a line", at: "2026-12-01T11:00:00.000Z", status: "waiting" });
  assert.equal(await proposals.get("nope"), undefined);
  assert.equal(await proposals.settle("p1", "sent", "d9"), true);
  assert.equal(await proposals.settle("p1", "dismissed"), false);
  assert.equal((await proposals.get("p1"))!.sentDocId, "d9");
  assert.deepEqual((await proposals.waiting(10)).map((proposal) => proposal.id), ["p2"]);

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
  await sends.sent(sha("c"), "d1");
  assert.equal((await sends.byStatus(sha("s")))!.docId, "d1");
  // A send that ran out is forgotten, unless it became a document.
  await sends.clear("2026-12-04T00:00:00.000Z");
  assert.equal((await sends.byStatus(sha("s")))!.docId, "d1");
  assert.equal(await sends.byStatus(sha("s2")), undefined);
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
});
