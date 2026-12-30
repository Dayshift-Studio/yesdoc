import assert from "node:assert/strict";
import test from "node:test";

import { createAssistant, DraftChanged } from "../src/assemble.ts";
import { memoryDrafts, type Draft } from "../src/drafts.ts";

const start: Draft = {
  id: "d".repeat(22), rev: 1, owner: "a1", at: "2026-12-03T10:00:00.000Z",
  input: { title: "Repair estimate", parts: [] }, lit: [], answers: {},
};
const assistant = (content: string) => createAssistant({
  apiKey: "test", fetch: async () => Response.json({ choices: [{ message: { content } }] }),
});

test("two concurrent chat replies both stay with the draft, along with picks made during the calls", async () => {
  const drafts = memoryDrafts();
  await drafts.add(start);
  await drafts.tried(start.id, { field: { keys: "3" } }, start.at, 1);
  await Promise.all([
    assistant("First answer").turn(drafts, start, "First question"),
    assistant("Second answer").turn(drafts, start, "Second question"),
  ]);
  const saved = (await drafts.get(start.id))!;
  assert.equal(saved.rev, 3);
  assert.deepEqual(saved.answers, { field: { keys: "3" } });
  assert.equal(saved.chat?.length, 4);
  assert.deepEqual([0, 2].map(i => saved.chat!.slice(i, i + 2).map(m => m.text)).sort(), [
    ["First question", "First answer"], ["Second question", "Second answer"],
  ]);
});

test("a reallocated draft, repeated write conflicts and an empty reply never report a successful turn", async () => {
  const drafts = memoryDrafts();
  await drafts.add(start);
  await assert.rejects(assistant("").turn(drafts, start, "Any changes?"), /no answer/);
  const chat = assistant("A reply");
  await assert.rejects(chat.turn({ ...drafts, save: async () => false }, start, "Question"), DraftChanged);
  await drafts.reown("a1", "a2");
  await assert.rejects(chat.turn(drafts, start, "Question"), DraftChanged);
  assert.deepEqual(await drafts.get(start.id), { ...start, owner: "a2" });
});
