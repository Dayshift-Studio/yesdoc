import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { canonical, fingerprint } from "../src/canonical.ts";
import { appendLog, checkLog, nextLine } from "../src/log.ts";
import { SqliteStore } from "../src/store-sqlite.ts";
import { GENESIS, LogConflict, VersionConflict } from "../src/store.ts";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

function tempDb(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-store-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "yesdoc.sqlite");
}

test("a version is stored once and never changed", async () => {
  const store = new SqliteStore(":memory:");
  const frozen = { draftId: "d1", n: 1, totalCents: 100 };
  const version = { docId: "d1", n: 1, bytes: canonical(frozen), fingerprint: fingerprint(frozen) };
  await store.putVersion(version);
  await store.putVersion(version);
  assert.deepEqual(await store.getVersion("d1", 1), version);
  assert.equal(await store.getVersion("d1", 2), undefined);

  const other = { ...frozen, totalCents: 200 };
  await assert.rejects(
    store.putVersion({ docId: "d1", n: 1, bytes: canonical(other), fingerprint: fingerprint(other) }),
    VersionConflict,
  );
  assert.deepEqual(await store.getVersion("d1", 1), version);
});

test("blobs are kept under their SHA-256", async () => {
  const store = new SqliteStore(":memory:");
  const bytes = new TextEncoder().encode("%PDF-1.7 pretend");
  const key = await store.putBlob(bytes);
  assert.equal(key, createHash("sha256").update(bytes).digest("hex"));
  assert.equal(await store.putBlob(bytes), key);
  assert.deepEqual(await store.getBlob(key), bytes);
  assert.equal(await store.getBlob(sha("nothing")), undefined);
});

test("the log chains each line to the one before", async () => {
  const store = new SqliteStore(":memory:");
  const at = new Date("2026-12-01T10:00:00Z");
  const first = await appendLog(store, "d1", { kind: "created", data: { by: "office@example.com" }, at });
  const second = await appendLog(store, "d1", { kind: "frozen", data: { n: 1, fingerprint: sha("v1") }, at });
  await appendLog(store, "d2", { kind: "created", at });

  assert.equal(first.prev, GENESIS);
  assert.equal(second.prev, first.hash);
  assert.equal(second.seq, 2);

  const lines = await store.readLog("d1");
  assert.deepEqual(lines, [first, second]);
  assert.deepEqual(checkLog(lines), { ok: true, head: second.hash, length: 2 });
  assert.deepEqual(await store.logHead("d1"), second);
  assert.equal((await store.readLog("d2")).length, 1);
});

test("a changed, dropped or reordered line breaks the chain", async () => {
  const store = new SqliteStore(":memory:");
  for (const kind of ["created", "frozen", "code sent", "signed"]) await appendLog(store, "d1", { kind });
  const lines = await store.readLog("d1");

  const changed = lines.map((l) => ({ ...l }));
  changed[1]!.data = { n: 2 };
  assert.deepEqual(checkLog(changed), { ok: false, seq: 2, problem: "line was changed after it was written" });

  const dropped = [lines[0]!, ...lines.slice(2)];
  assert.equal(checkLog(dropped).ok, false);

  const swapped = [lines[0]!, lines[2]!, lines[1]!, lines[3]!];
  assert.equal(checkLog(swapped).ok, false);
});

test("an append on a stale head is refused", async () => {
  const store = new SqliteStore(":memory:");
  const first = await appendLog(store, "d1", { kind: "created" });
  const a = nextLine("d1", first, { kind: "signed" });
  const b = nextLine("d1", first, { kind: "declined" });
  await store.appendEvent("d1", a, first.hash);
  await assert.rejects(store.appendEvent("d1", b, first.hash), LogConflict);
  assert.deepEqual(
    (await store.readLog("d1")).map((l) => l.kind),
    ["created", "signed"],
  );
});

test("two connections racing on one file: only one append wins", async (t) => {
  const path = tempDb(t);
  const one = new SqliteStore(path);
  const two = new SqliteStore(path);
  t.after(() => (one.close(), two.close()));

  const first = await appendLog(one, "d1", { kind: "created" });
  const seen = await two.logHead("d1");
  assert.deepEqual(seen, first);

  const results = await Promise.allSettled([
    one.appendEvent("d1", nextLine("d1", first, { kind: "signed" }), first.hash),
    two.appendEvent("d1", nextLine("d1", seen, { kind: "declined" }), first.hash),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.ok((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason instanceof LogConflict);
  assert.equal(checkLog(await two.readLog("d1")).ok, true);
  assert.equal((await one.readLog("d1")).length, 2);
});

test("the log survives reopening the file", async (t) => {
  const path = tempDb(t);
  const store = new SqliteStore(path);
  await appendLog(store, "d1", { kind: "created", data: { list: [1, "two", null, { deep: true }] } });
  store.close();
  const again = new SqliteStore(path);
  t.after(() => again.close());
  const lines = await again.readLog("d1");
  assert.deepEqual(lines[0]!.data, { list: [1, "two", null, { deep: true }] });
  assert.equal(checkLog(lines).ok, true);
});

function challenge(id: string, code: string, expiresAt = 10_000) {
  return { id, docId: "d1", n: 1, fingerprint: sha("v1"), to: "sam@example.com", codeHash: sha(code), expiresAt, maxTries: 5 };
}

test("a code works once", async () => {
  const store = new SqliteStore(":memory:");
  await store.createChallenge(challenge("c1", "123456"));
  const used = await store.consumeChallenge("c1", sha("123456"), 1000);
  assert.equal(used.ok, true);
  assert.equal(used.ok && used.challenge.n, 1);
  assert.deepEqual(await store.consumeChallenge("c1", sha("123456"), 1001), { ok: false, reason: "used" });
  assert.deepEqual(await store.consumeChallenge("nope", sha("123456"), 1001), { ok: false, reason: "missing" });
  await assert.rejects(store.createChallenge(challenge("c1", "654321")));
});

test("a code locks after its tries run out", async () => {
  const store = new SqliteStore(":memory:");
  await store.createChallenge(challenge("c1", "123456"));
  for (let left = 4; left >= 0; left--)
    assert.deepEqual(await store.consumeChallenge("c1", sha("000000"), 1000), { ok: false, reason: "wrong", triesLeft: left });
  assert.deepEqual(await store.consumeChallenge("c1", sha("123456"), 1000), { ok: false, reason: "locked" });
});

test("a code expires", async () => {
  const store = new SqliteStore(":memory:");
  await store.createChallenge(challenge("c1", "123456", 5000));
  assert.deepEqual(await store.consumeChallenge("c1", sha("123456"), 5000), { ok: false, reason: "expired" });
});

test("two connections racing to use one code: only one succeeds", async (t) => {
  const path = tempDb(t);
  const one = new SqliteStore(path);
  const two = new SqliteStore(path);
  t.after(() => (one.close(), two.close()));
  await one.createChallenge(challenge("c1", "123456"));
  const results = await Promise.all([
    one.consumeChallenge("c1", sha("123456"), 1000),
    two.consumeChallenge("c1", sha("123456"), 1000),
  ]);
  assert.deepEqual(results.map((r) => r.ok).sort(), [false, true]);
});

test("a sealed PDF is found by its hash", async () => {
  const store = new SqliteStore(":memory:");
  const seal = { sha256: sha("sealed"), docId: "d1", n: 2, sealedAt: "2026-12-01T10:05:00.000Z" };
  await store.recordSeal(seal);
  assert.deepEqual(await store.findSealByHash(seal.sha256), seal);
  assert.equal(await store.findSealByHash(sha("other")), undefined);
});
