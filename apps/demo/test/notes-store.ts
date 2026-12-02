// What every notes store is held to: memory and SQLite here, Convex in apps/cloud.

import assert from "node:assert/strict";

import type { NoteSet, ReaderNotes } from "../src/notes.ts";

export async function holdsNotes(store: ReaderNotes) {
  const set = (keyHash: string, docId: string, createdAt: string): NoteSet => ({ keyHash, docId, createdAt, notes: [] });
  const cap = { since: "2026-12-01T17:00:00.000Z", most: 2 };
  assert.equal(await store.start(set("a", "doc1", "2026-12-01T16:00:00.000Z"), cap), true);
  assert.equal(await store.start(set("b", "doc1", "2026-12-01T18:00:00.000Z"), cap), true);
  assert.equal(await store.start(set("c", "doc1", "2026-12-01T18:00:01.000Z"), cap), true);
  // Two since the hour began: the cap is reached for this document, not for another.
  assert.equal(await store.start(set("d", "doc1", "2026-12-01T18:00:02.000Z"), cap), false);
  assert.equal(await store.start(set("e", "doc2", "2026-12-01T18:00:02.000Z"), cap), true);
  assert.equal(await store.get("d"), undefined);
  assert.deepEqual(await store.get("b"), set("b", "doc1", "2026-12-01T18:00:00.000Z"));

  const left = { leftAt: "2026-12-01T18:05:00.000Z", rev: 2, by: "Claude", summary: "s", notes: [{ at: "terms", flag: "attention" as const, note: "n" }] };
  assert.equal(await store.leave("b", left), true);
  assert.equal(await store.leave("nope", left), false);
  assert.deepEqual(await store.get("b"), { ...set("b", "doc1", "2026-12-01T18:00:00.000Z"), ...left });
  // Leaving again replaces everything, including what is now left out.
  assert.equal(await store.leave("b", { leftAt: "2026-12-01T18:06:00.000Z", rev: 2, notes: [], by: undefined, summary: undefined }), true);
  const now = (await store.get("b"))!;
  assert.deepEqual([now.by, now.summary, now.notes, now.leftAt], [undefined, undefined, [], "2026-12-01T18:06:00.000Z"]);
  await store.forget("b");
  assert.equal(await store.get("b"), undefined);
  assert.equal(await store.leave("b", left), false);
}
