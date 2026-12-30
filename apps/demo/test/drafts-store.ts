// What every store of drafts must do, whatever keeps it.

import assert from "node:assert/strict";

import type { Draft, Drafts } from "../src/drafts.ts";

export async function holdsDrafts(drafts: Drafts) {
  const draft: Draft = { id: "d".repeat(22), owner: "a1", rev: 1, input: { title: "Deck", parts: [] }, lit: [], answers: {}, at: "2026-12-03T10:00:00.000Z" };
  await drafts.add(draft);
  await drafts.add({ ...draft, id: "e".repeat(22), owner: "a2" });
  assert.deepEqual(await drafts.get(draft.id), draft);
  assert.equal(await drafts.get("nope"), undefined);

  const next: Draft = { ...draft, rev: 2, input: { title: "Cedar deck", parts: [] }, lit: [{ at: "title", change: "changed", say: "The title is now Cedar deck." }] };
  assert.equal(await drafts.save(1, next), true);
  // Saved on top of a revision that is gone: refused, and nothing changes.
  assert.equal(await drafts.save(1, { ...next, rev: 2, input: { title: "Lost", parts: [] } }), false);
  assert.equal(await drafts.save(2, { ...next, rev: 4 }), false);
  assert.deepEqual(await drafts.get(draft.id), next);

  await drafts.tried(draft.id, { group: { size: "large" } }, "2026-12-03T10:05:00.000Z");
  const tried = (await drafts.get(draft.id))!;
  assert.deepEqual(tried.answers, { group: { size: "large" } });
  assert.equal(tried.answeredAt, "2026-12-03T10:05:00.000Z");
  assert.equal(tried.rev, 2);
  // An edit that started before the person tried something keeps what they tried.
  assert.equal(await drafts.save(2, { ...next, rev: 3, input: { title: "Oak deck", parts: [] } }), true);
  const edited = (await drafts.get(draft.id))!;
  assert.deepEqual([edited.rev, edited.input.title], [3, "Oak deck"]);
  assert.deepEqual(edited.answers, { group: { size: "large" } });
  assert.equal(edited.answeredAt, "2026-12-03T10:05:00.000Z");

  assert.equal(await drafts.countSince("a1", "2026-12-03T09:00:00.000Z"), 1);
  assert.equal(await drafts.countSince("a1", "2026-12-03T11:00:00.000Z"), 0);

  // A guest's drafts go to the account it joined.
  await drafts.reown("a2", "a3");
  assert.equal((await drafts.get("e".repeat(22)))?.owner, "a3");
  assert.equal(await drafts.countSince("a3", "2026-12-03T09:00:00.000Z"), 1);
  assert.equal((await drafts.get(draft.id))?.owner, "a1");
}
