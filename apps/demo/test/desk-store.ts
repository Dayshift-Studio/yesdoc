// What every desk store is held to: memory and SQLite here, Convex in apps/cloud.

import assert from "node:assert/strict";

import type { AgentDesk, DeskAsk } from "../src/desk.ts";

export async function holdsDesk(store: AgentDesk) {
  await store.sent("sam@x.test", "doc1", "2026-12-01T10:00:00.000Z");
  await store.sent("sam@x.test", "doc2", "2026-12-01T11:00:00.000Z");
  await store.sent("sam@x.test", "doc1", "2026-12-01T12:00:00.000Z");
  await store.sent("ann@x.test", "doc3", "2026-12-01T12:00:00.000Z");
  assert.deepEqual((await store.inbox("sam@x.test", 10)).map((one) => one.docId), ["doc2", "doc1"]);
  assert.deepEqual((await store.inbox("sam@x.test", 1)).map((one) => one.docId), ["doc2"]);

  // News on what they sent keeps only the latest time, and never mixes with what they were sent.
  await store.told("sam@x.test", "doc1", "2026-12-02T10:00:00.000Z");
  await store.told("sam@x.test", "doc4", "2026-12-02T11:00:00.000Z");
  await store.told("ann@x.test", "doc5", "2026-12-02T11:30:00.000Z");
  await store.told("sam@x.test", "doc1", "2026-12-02T12:00:00.000Z");
  assert.deepEqual(await store.news("sam@x.test", 10), [{ docId: "doc1", at: "2026-12-02T12:00:00.000Z" }, { docId: "doc4", at: "2026-12-02T11:00:00.000Z" }]);
  assert.deepEqual((await store.news("sam@x.test", 1)).map((one) => one.docId), ["doc1"]);
  assert.equal((await store.inbox("sam@x.test", 10)).length, 2);

  const ask = (id: string, askedAt: string, docId = "doc1"): DeskAsk => ({ id, email: "sam@x.test", docId, at: "p1", text: `q ${id}`, askedAt });
  const cap = { since: "2026-12-01T09:00:00.000Z", most: 2 };
  assert.equal(await store.ask(ask("a", "2026-12-01T10:00:00.000Z"), cap), true);
  assert.equal(await store.ask(ask("b", "2026-12-01T10:01:00.000Z", "doc2"), cap), true);
  assert.equal(await store.ask(ask("c", "2026-12-01T10:02:00.000Z"), cap), false);
  assert.deepEqual((await store.asks("sam@x.test")).map((one) => one.id), ["a", "b"]);
  assert.deepEqual((await store.asks("sam@x.test", "doc2")).map((one) => one.id), ["b"]);
  assert.deepEqual(await store.asks("ann@x.test"), []);

  assert.equal(await store.answer("sam@x.test", "a", { text: "yes", by: "Claude", at: "2026-12-01T10:05:00.000Z" }), true);
  assert.equal(await store.answer("ann@x.test", "a", { text: "no", at: "2026-12-01T10:05:00.000Z" }), false);
  assert.equal(await store.answer("sam@x.test", "zz", { text: "no", at: "2026-12-01T10:05:00.000Z" }), false);
  assert.equal((await store.asks("sam@x.test", "doc1"))[0]!.answer?.text, "yes");

  // Two connected assistants can pick up the same open question. The
  // first answer stays put. A repeat after a lost response is harmless.
  const answers = ["First", "Second"].map((text, i) => ({ text, at: "2026-12-01T10:06:0" + i + ".000Z" }));
  const won = await Promise.all(answers.map(answer => store.answer("sam@x.test", "b", answer)));
  assert.equal(won.filter(Boolean).length, 1);
  const winner = answers[won.indexOf(true)]!;
  assert.equal(await store.answer("sam@x.test", "b", { ...winner, by: "Another", at: "2026-12-01T10:08:00.000Z" }), true);
  assert.deepEqual((await store.asks("sam@x.test", "doc2"))[0]!.answer, winner);

  assert.equal(await store.lastChecked("sam@x.test"), undefined);
  await store.checked("sam@x.test", "Claude", "2026-12-01T10:00:00.000Z");
  await store.checked("sam@x.test", "Claude", "2026-12-01T11:00:00.000Z");
  assert.deepEqual(await store.lastChecked("sam@x.test"), { by: "Claude", at: "2026-12-01T11:00:00.000Z" });
}
