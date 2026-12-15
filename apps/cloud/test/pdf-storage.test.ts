import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import test from "node:test";
import { convexTest } from "convex-test";
import schema from "../convex/schema.ts";
import { ConvexStore, type ConvexCalls } from "../src/convex-store.ts";

const KEY = "local-test-pdf-storage-fixture";
process.env.YESDOC_STORE_KEY = KEY;

function fixture() {
  const db = convexTest(schema, {
    "../convex/store.ts": () => import("../convex/store.ts"),
    "../convex/_generated/api.js": async () => ({}),
  });
  const host = (pdfStorage = false, key = KEY) => new ConvexStore(db as unknown as ConvexCalls, key, { pdfStorage });
  return { host, db };
}
const pdf = (size: number) => new Uint8Array(Buffer.concat([Buffer.from("%PDF-1.7\n"), randomBytes(size)]));

test("new PDF file bytes survive a cold read, writer rollback and duplicate upload with the original fingerprint", async () => {
  const { host } = fixture();
  const old = pdf(50_000), fresh = pdf(1_100_000);
  const before = await host().putBlob(old);
  const sha = await host(true).putBlob(fresh);
  assert.equal(sha, createHash("sha256").update(fresh).digest("hex"));
  assert.equal(await host().putBlob(fresh), sha);
  assert.equal(await host(true).putBlob(old), before);
  assert.deepEqual(await host().getBlob(sha), fresh);
  assert.deepEqual(await host(true).getBlob(before), old);
  const usage = await host().usage();
  assert.equal(usage.totals.bytes, old.length + fresh.length);
  assert.equal(usage.totals.fileBytes, fresh.length);
  assert.equal(usage.month.fileBytes, fresh.length);
  await assert.rejects(host(false, "unrelated-installation-key-123").getBlob(sha), /not open/);
});

test("file data stays private, and lost or altered bytes cannot be returned as a signed copy", async () => {
  const { db, host } = fixture();
  const first = pdf(12_000), second = pdf(12_000);
  const [sha, same] = await Promise.all([host(true).putBlob(first), host(true).putBlob(first)]);
  assert.equal(sha, same);
  const b = await host(true).putBlob(second);
  assert.equal((await host().usage()).totals.fileBytes, first.length + second.length);
  // Inject faults only in this disposable storage adapter. Check via a fresh host.
  await db.run(async ctx => {
    const files = await ctx.db.system.query("_storage").collect();
    assert.equal(files.length, 2);
    const one = (await ctx.db.query("blobs").withIndex("by_sha", q => q.eq("sha256",sha)).unique())!;
    const two = (await ctx.db.query("blobs").withIndex("by_sha", q => q.eq("sha256",b)).unique())!;
    assert.ok("file" in one && "file" in two);
    await ctx.db.patch(one._id, { file: two.file });
  });
  await assert.rejects(host().getBlob(sha), /does not match/);
  await db.run(async ctx => {
    const two = (await ctx.db.query("blobs").withIndex("by_sha", q => q.eq("sha256",b)).unique())!;
    assert.ok("file" in two);
    await ctx.storage.delete(two.file);
  });
  await assert.rejects(host().getBlob(b), /missing|incomplete/);
});

test("a caller cannot change the saved PDF by reusing its upload buffer", async () => {
  const {host} = fixture();
  const store=host(true);
  const bytes = Buffer.from(pdf(800));
  const copy = Buffer.from(bytes);
  const key = await store.putBlob(bytes);
  bytes.fill(0);
  const found = await store.getBlob(key);
  assert.ok(found && Buffer.from(found).equals(copy));
  found.fill(0);
  assert.ok(Buffer.from((await store.getBlob(key))!).equals(copy));
});
