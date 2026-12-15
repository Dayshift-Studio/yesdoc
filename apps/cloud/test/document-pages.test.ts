import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { convexTest } from "convex-test";
import * as index from "@yesdoc/demo/src/docs.ts";
import { SigningService } from "@yesdoc/core";
import { sampleForSelf } from "@yesdoc/demo/src/home-examples.ts";
import { ConvexStore, type ConvexCalls } from "../src/convex-store.ts";
import { launchReport } from "../src/launch-report.ts";
import schema from "../convex/schema.ts";

const key = "doc-index-private-fixture-key";
process.env.YESDOC_STORE_KEY = key;
function hosted() {
  const db = convexTest(schema, {
    "../convex/store.ts": () => import("../convex/store.ts"),
    "../convex/_generated/api.js": async () => ({}),
  }) as unknown as ConvexCalls;
  return new ConvexStore(db, key);
}

test("a hosted report finds a repeat across a thousand jobs and keeps the earliest send dates", async () => {
  const store = hosted(), docs = store.docIndex();
  const start = "2026-10-01T12:00:00.000Z";
  const service = new SigningService({ store, sealKey: { identity: async () => assert.fail("No signing in this report") }, demo: true });
  const invite = async (day: number) => {
    const { docId } = await service.create(sampleForSelf("fence", "2026-10-01")!);
    await docs.add(docId, start, "office");
    const acceptedAt = new Date(Date.parse(start) + day * 86_400_000).toISOString();
    await docs.recordDelivery(docId, { acceptedAt, rev: 1, attempted: ["s1"], failed: [] });
  };
  await invite(0);
  for (let i = 0; i < 1001; i++) await docs.add("job-" + i, start, "other");
  await invite(1);
  await invite(45);
  const report = await launchReport(store, docs, Date.parse("2026-12-01T12:00:00.000Z"));
  assert.equal(report.activity.indexed, 1004);
  assert.equal(report.activity.withoutDeliveryRecord, 1001);
  assert.equal(report.activity.externalInvites, 3);
  assert.equal(report.retention.repeatedWithin30Days, 1);
});

for (const backend of ["sqlite", "memory", "hosted"]) {
  test(backend + " pages keep equal timestamps in order and hold their place across new agreements", async t => {
    const db = new DatabaseSync(":memory:");
    t.after(() => db.close());
    const docs = backend === "sqlite" ? index.sqliteDocIndex(db)
      : backend === "memory" ? index.memoryDocIndex() : hosted().docIndex();
    const createdAt = "2026-12-10T10:00:00.000Z";
    await docs.add("oldest", "2026-12-09T12:00:00.000Z", "a");
    await docs.add("earlier", createdAt, "a");
    await docs.add("between", createdAt, "b");
    await docs.add("later", createdAt, "a");
    await docs.add("latest", createdAt, "a");
    await docs.add("earlier", createdAt, "b"); // Duplicate index inserts never transfer ownership.
    await docs.recordDelivery("earlier", { rev: 1, attempted: ["client"], failed: [], acceptedAt: createdAt });
    const first = await docs.page({ limit: 2, owner: "a" });
    assert.deepEqual(first.rows.map(r => r.docId), ["latest", "later"]);
    assert.ok(first.cursor);
    await docs.add("new", createdAt, "a");
    const next = await docs.page({ limit: 2, owner: "a", cursor: first.cursor });
    assert.deepEqual(next.rows, [
      { docId: "earlier", createdAt, owner: "a", delivery: { rev: 1, failed: [], acceptedAt: createdAt } },
      { docId: "oldest", createdAt: "2026-12-09T12:00:00.000Z", owner: "a" },
    ]);
    assert.equal(next.cursor, undefined);
    assert.deepEqual((await docs.page({ limit: 2, owner: "b" })).rows.map(r => r.docId), ["between"]);
    assert.deepEqual((await docs.page({ limit: 10 })).rows.map(r => r.docId), ["new", "latest", "later", "between", "earlier", "oldest"]);
    await assert.rejects(docs.page({ owner: "b", limit: 2, cursor: first.cursor }), index.DocCursorError);
    await assert.rejects(docs.page({ owner: "a", limit: 2, cursor: "bad" }), index.DocCursorError);
    await assert.rejects(docs.page({ owner: "a", limit: 0 }), RangeError);
    await assert.rejects(docs.page({ owner: "a", limit: 201 }), RangeError);
  });
}
