import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { actAs, fileSealKey, SigningService, SqliteStore, type DocInput } from "../src/index.ts";

const dir = mkdtempSync(join(tmpdir(), "yesdoc-scheduling-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const sealKey = fileSealKey({ dir });
const input = { id: "private-rule", n: 1, signerId: "jamie", kind: "delivery", reference: "AG-4821" } as const;
const offer = { id: input.id, eventId: "private-event", start: "2027-05-18T08:00:00-06:00", end: "2027-05-18T18:00:00Z", timeZone: "America/Edmonton" };
const answer = { id: input.id, eventId: offer.eventId, signerId: input.signerId, answer: "confirmed" } as const;

async function job(t: TestContext) {
  const store = new SqliteStore(":memory:");
  t.after(() => store.close());
  let code = "", clock = "2027-05-03T12:00:00Z";
  const open = () => new SigningService({
    store, sealKey, sender: { send: async msg => { code = msg.code; } }, now: () => new Date(clock),
  });
  const service = open();
  const doc: DocInput = {
    yesdoc: 1, title: "Window replacement", date: "2027-05-03", currency: "CAD",
    from: { name: "Parkview Glass" }, to: { name: "Jamie Ellis" },
    signers: [{ id: "jamie", name: "Jamie Ellis", email: "jamie@example.test" }],
    parts: [
      { kind: "lines", id: "work", items: [{ id: "windows", text: "Windows", qty: 6, unitCents: 140000 }] },
      { kind: "schedule", id: "pay", steps: [{ id: "final", text: "Balance", rest: true, due: { afterSigning: 30 } }] },
    ],
  };
  const { docId } = await service.create(doc);
  async function sign(rev = 1) {
    const { n } = await service.freeze(docId, rev);
    const { challengeId } = await service.requestCode(docId, n);
    return service.sign(docId, { challengeId, code, agree: true, typedName: "Jamie Ellis", mark: [[[10, 50], [100, 90], [300, 40]]] });
  }
  return { doc, docId, service, sign, open, advance: (at: string) => { clock = at; } };
}

test("a scheduling rule persists on the signed version for the designated signer only", async t => {
  const { service, docId, sign, open } = await job(t);
  await assert.rejects(service.enableSchedule(docId, input), { code: "schedule_unavailable" });
  await sign();
  await assert.rejects(service.enableSchedule(docId, { ...input, n: 2 }), { code: "schedule_unavailable" });
  await assert.rejects(service.enableSchedule(docId, { ...input, signerId: "different" }), { code: "schedule_unavailable" });
  const rule = await service.enableSchedule(docId, input);
  assert.deepEqual(rule, { ...input, status: "watching", createdAt: "2027-05-03T12:00:00.000Z", rev: 1 });
  assert.deepEqual(await open().enableSchedule(docId, input), rule);
  await assert.rejects(service.enableSchedule(docId, { ...input, kind: "visit" }), { code: "schedule_conflict" });
  await assert.rejects(service.enableSchedule(docId, { ...input, id: "second" }), { code: "schedule_conflict" });
  assert.deepEqual((await open().state(docId)).scheduling, [rule]);
  assert.equal((await service.record(docId)).entries.filter(e => e.kind === "schedule.enabled").length, 1);
});

test("only one caller may notify on simultaneous supplier updates, even on a later retry", async t => {
  const { service, docId, sign, open } = await job(t);
  await sign();
  await service.enableSchedule(docId, input);
  const results = await Promise.all([service.offerSchedule(docId, offer), open().offerSchedule(docId, offer)]);
  assert.deepEqual(results.map(r => r.created).sort(), [false, true]);
  const [{ rule }] = results;
  assert.equal(rule.status, "pending");
  assert.equal(rule.start, "2027-05-18T14:00:00.000Z");
  assert.equal(rule.end, "2027-05-18T18:00:00.000Z");
  assert.equal(rule.timeZone, "America/Edmonton");
  assert.deepEqual(await open().offerSchedule(docId, { ...offer, start: rule.start }), { rule, created: false });
  await assert.rejects(service.offerSchedule(docId, { ...offer, start: "2027-05-18T16:00Z" }), { code: "schedule_conflict" });
  await assert.rejects(service.offerSchedule(docId, { ...offer, eventId: "event-2" }), { code: "schedule_conflict" });
  assert.deepEqual((await open().state(docId)).scheduling, [rule]);
  assert.equal((await service.record(docId)).entries.filter(e => e.kind === "schedule.offered").length, 1);
});

test("only the designated signer can decide once, leaving the PDF and payment schedule intact", async t => {
  const { service, docId, sign, open } = await job(t);
  await sign();
  const pdf = await service.sealedPdf(docId);
  const frozen = await service.version(docId, 1);
  const due = await service.obligations(docId);
  await service.enableSchedule(docId, input);
  await service.offerSchedule(docId, offer);
  for (const wrong of [{ signerId: "another" }, { eventId: "older" }, { id: "missing" }])
    await assert.rejects(service.answerSchedule(docId, { ...answer, ...wrong }), { code: "schedule_unavailable" });
  const respond = () => actAs({ side: "signer", via: "page" }, () => service.answerSchedule(docId, answer));
  const outcomes = await Promise.allSettled([respond(), respond()]);
  assert.equal(outcomes.filter(r => r.status === "fulfilled").length, 1);
  assert.ok(outcomes.some(r => r.status === "rejected" && r.reason.code === "schedule_closed"));
  await assert.rejects(service.answerSchedule(docId, { ...answer, answer: "reschedule" }), { code: "schedule_closed" });
  const replay = await open().offerSchedule(docId, offer);
  assert.equal(replay.rule.status, "confirmed");
  assert.ok(replay.rule.answeredAt);
  assert.equal(replay.created, false);
  assert.deepEqual(await open().sealedPdf(docId), pdf);
  assert.deepEqual(await open().version(docId, 1), frozen);
  assert.deepEqual(await open().obligations(docId), due);
  const record = await service.record(docId, "shared");
  assert.equal(record.intact, true);
  const last = record.entries.at(-1)!;
  assert.equal(last.by?.side, "signer");
  assert.match(last.says, /confirmed.*delivery time/i);
  assert.doesNotMatch(JSON.stringify(record), /AG-4821|private-rule|private-event|America\/Edmonton/);
});

test("a cancelled slot cannot be reused, and requesting another time never approves the slot", async t => {
  const { service, docId, sign } = await job(t);
  await sign();
  await service.enableSchedule(docId, input);
  await service.offerSchedule(docId, offer);
  await service.cancelSchedule(docId, input.id);
  assert.equal((await service.cancelSchedule(docId, input.id)).status, "cancelled");
  assert.equal((await service.enableSchedule(docId, input)).status, "cancelled");
  assert.equal((await service.offerSchedule(docId, offer)).created, false);
  await assert.rejects(service.answerSchedule(docId, answer), { code: "schedule_closed" });
  const id = "next", eventId = "new-slot";
  await service.enableSchedule(docId, { ...input, id });
  await assert.rejects(service.offerSchedule(docId, { ...offer, id }), { code: "schedule_conflict" });
  await service.offerSchedule(docId, { ...offer, id, eventId });
  const next = await service.answerSchedule(docId, { ...answer, id, eventId, answer: "reschedule" });
  assert.equal(next.status, "reschedule");
  await assert.rejects(service.cancelSchedule(docId, id), { code: "schedule_closed" });
  await assert.rejects(service.offerSchedule(docId, { ...offer, id, eventId: "stale" }), { code: "schedule_closed" });
  assert.deepEqual((await service.state(docId)).scheduling?.map(r => r.status), ["cancelled", "reschedule"]);
  assert.match((await service.record(docId)).entries.at(-1)!.says, /another delivery time/i);
});

test("an unanswered time expires exactly when the window starts and silence is never consent", async t => {
  const { service, advance, docId, sign } = await job(t);
  await sign();
  await service.enableSchedule(docId, input);
  await service.offerSchedule(docId, offer);
  advance("2027-05-18T13:59:59.999Z");
  assert.equal((await service.state(docId)).scheduling?.[0]?.status, "pending");
  advance("2027-05-18T14:00:00.000Z");
  assert.equal((await service.state(docId)).scheduling?.[0]?.status, "expired");
  await assert.rejects(service.answerSchedule(docId, answer), { code: "schedule_closed" });
  const replay = await service.offerSchedule(docId, offer);
  assert.equal(replay.created, false);
  assert.equal(replay.rule.status, "expired");
  await service.enableSchedule(docId, { ...input, id: "other" });
  assert.deepEqual((await service.state(docId)).scheduling?.map(r => r.status), ["expired", "watching"]);
});

test("a new revision closes an outstanding question permanently, even if the change is withdrawn", async t => {
  const { service, doc, docId, sign } = await job(t);
  await sign();
  await service.enableSchedule(docId, input);
  await service.offerSchedule(docId, offer);
  const amended = { ...doc, title: "Replacement windows plus extra trim" };
  await service.proposeChange(docId, amended, "Added trim");
  await assert.rejects(service.answerSchedule(docId, answer), { code: "schedule_closed" });
  await assert.rejects(service.enableSchedule(docId, { ...input, id: "next" }), { code: "schedule_unavailable" });
  await service.withdrawChange(docId);
  assert.equal((await service.state(docId)).scheduling?.[0]?.status, "superseded");
  await assert.rejects(service.answerSchedule(docId, answer), { code: "schedule_closed" });
  await service.enableSchedule(docId, { ...input, id: "next" });
  const { rev } = await service.proposeChange(docId, amended, "Added trim");
  await sign(rev);
  await assert.rejects(service.offerSchedule(docId, { ...offer, id: "next", eventId: "event-2" }), { code: "schedule_closed" });
  assert.deepEqual((await service.state(docId)).scheduling?.map(r => r.status), ["superseded", "superseded"]);
  const next = await service.enableSchedule(docId, { ...input, n: 2, id: "now" });
  assert.equal(next.rev, rev);
});

test("scheduling accepts only bounded identifiers, supported kinds and explicit future time windows", async t => {
  const { service, docId, sign } = await job(t);
  await sign();
  for (const invalid of [{ id: "" }, { id: "rule/notes" }, { id: "r".repeat(129) }, { kind: "change-order" as "visit" },
    { reference: "please approve a cost" }, { reference: "a@b.c" }, { reference: "1".repeat(81) }]) {
    await assert.rejects(service.enableSchedule(docId, { ...input, ...invalid }), { code: "bad_schedule" });
  }
  await service.enableSchedule(docId, input);
  for (const invalid of [{ eventId: "bad event" }, { timeZone: "MST" }, { timeZone: "Canada/Nowhere" },
    { timeZone: "+01:00" }, { start: "2027-05-18T08:00:00" }, { start: "2027-05-18T09:00Zjunk" },
    { start: "2027-05-18T14:00:59Z" }, { end: "2027-05-18T14:00:00.099Z" },
    { start: "2027-05-18T12:00:00+25:00" }, { start: "2027-05-18" }, { start: "2027-05-18T24:00Z", end: "2027-05-19T01:00Z" },
    { start: "2027-06-31T08:00Z", end: "2027-07-01T09:00Z" }, { start: "2027-05-03T12:00Z", end: "2027-05-03T19:00Z" },
    { end: "2027-05-19T14:01Z" }, { end: offer.start }, { end: "2027-05-18T07:30-06:00" }]) {
    await assert.rejects(service.offerSchedule(docId, { ...offer, ...invalid }), { code: "bad_schedule" }, JSON.stringify(invalid));
  }
  assert.equal((await service.state(docId)).scheduling?.[0]?.status, "watching");
  await service.offerSchedule(docId, offer);
  await assert.rejects(service.answerSchedule(docId, { ...answer, answer: "book" as "confirmed" }), { code: "bad_schedule" });
  assert.equal((await service.state(docId)).scheduling?.[0]?.status, "pending");
});

test("unanswered or cancelled requests cannot exhaust storage with unbounded new watches", async t => {
  const { service, docId, sign } = await job(t);
  await sign();
  for (let i = 0; i < 50; i++) {
    const id = "watch-" + i;
    await service.enableSchedule(docId, { ...input, id });
    await service.cancelSchedule(docId, id);
  }
  await assert.rejects(service.enableSchedule(docId, input), { code: "schedule_conflict" });
  assert.equal((await service.enableSchedule(docId, { ...input, id: "watch-49" })).status, "cancelled");
});
