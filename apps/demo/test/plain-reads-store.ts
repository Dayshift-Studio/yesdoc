// What every plain-read store is held to: memory and SQLite here, Convex in apps/cloud.

import assert from "node:assert/strict";

import type { PlainRead, PlainReads } from "../src/plain-read.ts";

export async function holdsPlainReads(reads: PlainReads) {
  const one: PlainRead = { key: "k1", model: "m", at: "2026-12-03T16:00:00.000Z", signer: { name: "A", notes: [] }, sender: { name: "B", notes: [] } };
  assert.equal(await reads.get("k1"), undefined);
  assert.deepEqual(await reads.keep(one), one);
  // A second read of the same wording does not replace the first: both sides keep seeing the same one.
  assert.deepEqual(await reads.keep({ ...one, model: "other" }), one);
  assert.deepEqual(await reads.get("k1"), one);
}
