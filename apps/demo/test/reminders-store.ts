// What every document index must hold for the reminders YesDoc sends by itself.
import assert from "node:assert/strict";

import type { DocIndex } from "../src/docs.ts";

export async function holdsReminders(docs: DocIndex) {
  const at = "2026-12-10T15:00:00.000Z", until = "2026-12-11T15:00:00.000Z";
  const row = (dueAt: string) => ({ every: 3, left: 5, dueAt, after: 0 });
  for (const [i, id] of ["late", "due", "soon", "never"].entries()) await docs.add(id, `2026-12-01T00:00:0${i}.000Z`, "a1");
  await docs.setReminders("late", row("2026-12-08T15:00:00.000Z"));
  await docs.setReminders("due", row(at));
  await docs.setReminders("soon", row("2026-12-10T15:00:00.001Z"));
  assert.equal(await docs.reminders("never"), undefined);
  assert.deepEqual((await docs.page({ limit: 10, owner: "a1" })).rows.map((one) => one.reminders?.dueAt), [undefined, "2026-12-10T15:00:00.001Z", at, "2026-12-08T15:00:00.000Z"]);

  const taken = (await Promise.all([docs.claimReminders(at, until, 1), docs.claimReminders(at, until, 1), docs.claimReminders(at, until, 1)])).flat();
  assert.deepEqual(taken, [{ docId: "late", reminders: row(until) }, { docId: "due", reminders: row(until) }]);
  assert.deepEqual(await docs.claimReminders(at, until, 10), []);

  // Turned off while the run was sending, then what the run leaves behind.
  await docs.setReminders("late");
  const next = { ...row("2026-12-13T15:00:00.000Z"), left: 4 };
  for (const { docId, reminders } of taken) await docs.settleReminders(docId, reminders, next);
  assert.equal(await docs.reminders("late"), undefined);
  assert.deepEqual(await docs.reminders("due"), next);
  await docs.settleReminders("due", taken[1]!.reminders);
  assert.deepEqual(await docs.reminders("due"), next);
  await docs.settleReminders("due", next);
  assert.equal(await docs.reminders("due"), undefined);
}
