// What every document index must hold for the reminders YesDoc sends by itself.
import assert from "node:assert/strict";

import type { DocIndex, DueRows } from "../src/docs.ts";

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

  // A second opt-in may look just like the cancelled one. A stale worker must
  // neither reserve an email nor overwrite the new preference.
  const consent = { ...row(until), audience: "current", generation: "new" };
  const stale = { ...consent, generation: "old" };
  await docs.setReminders("due", consent);
  await docs.settleReminders("due", stale);
  assert.equal(await docs.reserveReminder("due", { rev: 1, at, scheduled: stale }), false);
  assert.deepEqual(await docs.reminders("due"), consent);

  // The scheduler, web page and connector share a reservation. A lost provider
  // response should not trigger a duplicate or count as a successful invitation.
  await docs.recordDelivery("due", { rev: 1, attempted: ["first"], failed: ["first"] });
  const race = await Promise.all([consent, undefined, undefined].map(scheduled =>
    docs.reserveReminder("due", { rev: 2, at, ...(scheduled && { scheduled }) })));
  assert.equal(race.filter(Boolean).length, 1);
  assert.deepEqual(await docs.delivery("due"), { rev: 2, failed: [], reminderAt: at, sending: true });
  assert.equal(await docs.reserveReminder("due", { rev: 1, at: until }), false);
  assert.equal(await docs.reserveReminder("due", { rev: 2, at: until, scheduled: consent }), true);
  await docs.recordDelivery("due", { rev: 2, attempted: ["second"], failed: [] });
  assert.equal(await docs.reserveReminder("due", { rev: 2, at: until, retry: true }), false);

  // A retry that also failed can be tried again at once. While its outcome is
  // unknown, only a few minutes pass before another. Reminders keep their day.
  const after = (minutes: number) => new Date(Date.parse(until) + minutes * 60_000).toISOString();
  const retry = (minutes: number) => docs.reserveReminder("due", { rev: 2, at: after(minutes), retry: true });
  const unsent = () => docs.recordDelivery("due", { rev: 2, attempted: ["third"], failed: ["third"] });
  await unsent();
  assert.deepEqual(await Promise.all([retry(1), retry(1)]), [true, false]);
  await unsent();
  assert.equal(await retry(2), true);
  assert.equal(await retry(6), false);
  assert.equal(await retry(7), true);
  assert.equal(await docs.reserveReminder("due", { rev: 2, at: after(60) }), false);

  // The provider can report failure before the mailer finishes, in parallel
  // on two workers. Only the worker that claimed it should notify the sender.
  const bounced = { rev: 1, bounced: "a", at: 10_000, round: 0 };
  const claims = await Promise.all([docs.recordDelivery("never", bounced), docs.recordDelivery("never", bounced)]);
  assert.deepEqual(claims.sort(), [false, true]);
  await docs.recordDelivery("never", { rev: 1, attempted: ["a", "b"], failed: [] });
  assert.deepEqual((await docs.delivery("never"))?.failed, ["a"]);
  assert.equal(await docs.recordDelivery("never", { ...bounced, at: 11_000 }), false);
  assert.equal(await docs.recordDelivery("never", { ...bounced, at: 400_000 }), true, "worker stopped during the notice");
  assert.equal(await docs.recordDelivery("never", { rev: 1, noticeFor: "a", round: 0, at: 10_000, sent: true }), false);
  assert.equal(await docs.recordDelivery("never", { rev: 1, noticeFor: "a", round: 0, at: 400_000, sent: true }), true);
  assert.equal(await docs.recordDelivery("never", { ...bounced, at: 800_000 }), false);
  assert.equal((await docs.delivery("never"))?.bounces, 1);

  const retryReceipt = { rev: 1, attempted: ["a"], failed: [], rounds: [{ signer: "a", round: 1 }] };
  await docs.recordDelivery("never", retryReceipt);
  assert.equal(await docs.recordDelivery("never", bounced), false, "late first bounce");
  assert.deepEqual((await docs.delivery("never"))?.failed, []);
  assert.equal(await docs.recordDelivery("never", { ...bounced, round: 1 }), true);
  await docs.recordDelivery("never", retryReceipt);
  assert.deepEqual((await docs.delivery("never"))?.failed, ["a"], "late acceptance cannot undo a bounce");
  await docs.recordDelivery("never", { rev: 2, attempted: ["b"], failed: [] });
  assert.equal(await docs.recordDelivery("never", { ...bounced, round: 1 }), false);
  assert.deepEqual(await docs.delivery("never"), { rev: 2, failed: [] }, "a new revision starts clean");
}

/** The same for the payment reminders. */
export const holdsPayReminders = ({ payReminders }: DocIndex) => holdsDueRows(payReminders as DueRows<{ dueAt: string }>);
/** And for the agreements still out for signing. */
export const holdsUnsigned = ({ unsigned }: DocIndex) => holdsDueRows(unsigned as unknown as DueRows<{ dueAt: string }>);

export const holdsTermDates = ({ termDates }: DocIndex) => holdsDueRows(termDates);

async function holdsDueRows(rows: DueRows<{ dueAt: string }>) {
  const at = "2026-12-10T15:00:00.000Z", until = "2026-12-11T15:00:00.000Z";
  const row = (dueAt: string, sent: Record<string, number> = {}) => ({ dueAt, sent });
  await rows.set("pay-late", row("2026-12-08T15:00:00.000Z", { "balance 2026-12-09": 1 }));
  await rows.set("pay-due", row(at));
  await rows.set("pay-soon", row("2026-12-10T15:00:00.001Z"));
  assert.equal(await rows.get("pay-never"), undefined);

  const taken = (await Promise.all([rows.claim(at, until, 1), rows.claim(at, until, 1), rows.claim(at, until, 1)])).flat();
  assert.deepEqual(taken, [{ docId: "pay-late", row: row(until, { "balance 2026-12-09": 1 }) }, { docId: "pay-due", row: row(until) }]);

  await rows.set("pay-late");
  const next = row("2026-12-12T15:00:00.000Z", { "balance 2026-12-13": 1 });
  assert.equal(await rows.settle("pay-late", taken[0]!.row, next), false);
  assert.equal(await rows.get("pay-late"), undefined);
  assert.equal(await rows.settle("pay-due", taken[1]!.row, next), true);
  assert.deepEqual(await rows.get("pay-due"), next);
  assert.equal(await rows.settle("pay-due", taken[1]!.row), false);
  assert.equal(await rows.settle("pay-due", next), true);
  assert.equal(await rows.get("pay-due"), undefined);
}
