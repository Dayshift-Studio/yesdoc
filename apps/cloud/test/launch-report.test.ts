import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backup } from "node:sqlite";
import { fileSealKey, sampleListingPdf, SigningService, SqliteStore } from "@yesdoc/core";
import { sqliteDocIndex } from "@yesdoc/demo/src/docs.ts";
import { sqliteDrafts } from "@yesdoc/demo/src/drafts.ts";
import { sampleForSelf } from "@yesdoc/demo/src/home-examples.ts";
import { joinPilot, PILOT_LIMIT } from "@yesdoc/demo/src/pilot.ts";
import { sqliteProposals } from "@yesdoc/demo/src/proposals.ts";
import { launchReport, retention } from "../src/launch-report.ts";

test("a repeat means two distinct agreements in the first 30 days, with mature and early cohorts separate", () => {
  const day = 86_400_000;
  assert.deepEqual(
    retention(
      new Map([
        ["a", [30 * day, 0]],
        ["b", [0, 30 * day + 1]],
        ["c", [39 * day, 40 * day]],
        ["d", [20 * day]],
      ]),
      40 * day,
    ),
    { businesses: 4, full30Days: 2, repeatedWithin30Days: 1, repeatRate: 0.5, stillObserving: 2, earlyRepeat: 1 },
  );
  assert.equal(retention(new Map(), 0).repeatRate, null);
});

test("pilot activation counts accounts from signup to external send and signing, without identifying anyone", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "yesdoc-pilot-report-"));
  const store = new SqliteStore(":memory:");
  t.after(() => { store.close(); rmSync(home, { recursive: true, force: true }); });
  const docs = sqliteDocIndex(store.db);
  const joined = Date.parse("2026-12-01T12:00:00Z");
  const minute = 60_000;
  const at = (offset: number) => new Date(joined + offset);
  for (let i = 0; i <= PILOT_LIMIT; i++) await joinPilot(store, "shop-" + i, "solo", at(0));
  await joinPilot(store, "shop-0", "business", at(3 * minute));
  let code = "";
  let clock = at(-minute);
  const service = new SigningService({
    store, now: () => clock, sealKey: fileSealKey({ dir: home }),
    sender: { send: async (message) => { code = message.code; } },
  });
  const input = sampleForSelf("fence", "2026-12-01")!;
  const create = async (shop: number) => {
    const { docId } = await service.create(input);
    await docs.add(docId, clock.toISOString(), "shop-" + shop);
    return docId;
  };
  const invite = (id: string, offset: number) =>
    docs.recordDelivery(id, { rev: 1, attempted: ["s1"], failed: [], acceptedAt: at(offset).toISOString() });
  const sign = async (id: string, rev = 1, typedName = "Erin McLeod") => {
    const { n } = await service.freeze(id, rev, { group: { Scope: "plus" }, ack: { "ack-terms": true } });
    const { challengeId } = await service.requestCode(id, n);
    await service.sign(id, { challengeId, code, typedName, mark: [[[8, 8], [172, 164], [600, 44]]], agree: true });
  };
  const earlier = await create(2);
  const earlierManual = await create(6);
  await invite(earlier, -minute);
  await invite(earlier, minute); // A resend cannot move a pre-pilot agreement into the cohort.
  clock = at(0);
  const first = await create(0);
  await invite(first, 5 * minute);
  const repeat = await create(0);
  await invite(repeat, 11 * minute);
  const second = await create(1);
  await invite(second, 5 * minute + 1);
  await invite(second, 8 * minute);
  const waitlisted = await create(PILOT_LIMIT);
  await invite(waitlisted, minute);
  await invite(await create(PILOT_LIMIT + 1), minute); // Outside the pilot.
  const manual = await create(3);
  const secondManual = await create(3);
  const failedManual = await create(7);
  await docs.recordDelivery(failedManual, { rev: 1, attempted: ["s1"], failed: ["s1"] });
  await docs.recordDelivery(await create(4), { rev: 1, attempted: ["s1"], failed: ["s1"] });
  const self = await create(5);
  await docs.recordDelivery(self, { rev: 1, attempted: ["s1"], failed: [] });
  const forOffice = { ...input, signers: [{ id: "s1", name: "Office", email: "OFFICE@example.test" }] };
  await sign(self, (await service.revise(self, forOffice, "Sign internally")).rev, "Office");
  const paper = await service.recordInPerson({
    recordedBy: "Staff",
    doc: { ...input, parts: [{ kind: "text", id: "scope", text: "Original paper contract." }],
      form: { pdf: await store.putBlob(await sampleListingPdf()), places: [], signedOnPaper: true } },
    signatures: [{ signerId: "s1", typedName: "Pat Soto", signedAt: clock.toISOString() }],
  });
  await docs.add(paper.docId, clock.toISOString(), "shop-8");
  const picks = { group: { Scope: "plus" }, ack: { "ack-terms": true } };
  const beforeInvite = await create(9);
  await service.requestCode(beforeInvite, (await service.freeze(beforeInvite, 1, picks)).n);
  await invite(beforeInvite, 6 * minute);
  const frozen = await create(10);
  await invite(frozen, 6 * minute);
  const requested = await create(11);
  await invite(requested, 6 * minute);
  clock = at(15 * minute);
  await service.freeze(frozen, 1, picks);
  await service.requestCode(requested, (await service.freeze(requested, 1, picks)).n);
  await service.revise(requested, { ...input, title: "New terms" }, "Review again");
  for (const id of [earlier, earlierManual, first, repeat, waitlisted, manual, secondManual, failedManual]) await sign(id);
  const revision = await service.revise(second, forOffice, "Sign internally");
  await sign(second, revision.rev, "Office");
  const report = await launchReport(store, docs, at(20 * minute).getTime());
  assert.deepEqual(report.pilotActivation, {
    firstGroup: PILOT_LIMIT, waitlisted: 1, sent: 5, sentWithin5Minutes: 1, signed: 1, sentAgain: 1,
    reachedSigning: 4, requestedCode: 3, signedWithoutRecordedInvite: 2,
    draftStartedOnly: null, awaitingReviewOnly: null,
  });
  assert.equal(report.activity.externalInvites, 9);
  assert.equal(report.activity.withoutDeliveryRecord, 4);
  assert.equal(report.activity.needsRetry, 1);
  assert.doesNotMatch(JSON.stringify(report), /shop-|Erin|example\.test|2026-12-01/);
  assert.ok(!JSON.stringify(report).includes(first));
});

test("pilot starts count only accounts without an indexed job, with a pending review taking precedence over a draft", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "yesdoc-pilot-starts-"));
  const store = new SqliteStore(":memory:");
  t.after(() => { store.close(); rmSync(home, { recursive: true, force: true }); });
  const docs = sqliteDocIndex(store.db);
  const drafts = sqliteDrafts(store.db);
  const proposals = sqliteProposals(store.db);
  const at = "2026-12-01T12:00:00.000Z";
  const before = "2026-12-01T11:59:59.999Z";
  for (let i = 0; i <= PILOT_LIMIT; i++) await joinPilot(store, "shop-" + i, "solo", new Date(at));
  const input = sampleForSelf("fence", "2026-12-01")!;
  for (const i of [0, 1, 2, 3, PILOT_LIMIT]) {
    const owner = "shop-" + i;
    await drafts.add({ id: owner, owner, at: i === 3 ? before : at, rev: 1, input: { title: "Private draft" }, lit: [], answers: {} });
    await proposals.add({ id: owner, owner, kind: "new", note: "Private review", at: i === 3 ? before : at,
      status: i === 0 ? "dismissed" : "waiting", input });
  }
  const service = new SigningService({ store, demo: true, sealKey: fileSealKey({ dir: home }) });
  const { docId } = await service.create(input);
  await docs.add(docId, at, "shop-2");
  store.db.exec("PRAGMA query_only = ON");
  const report = await launchReport(store, docs, Date.parse(at) + 60_000);
  assert.equal(report.pilotActivation.draftStartedOnly, 1);
  assert.equal(report.pilotActivation.awaitingReviewOnly, 1);
  assert.doesNotMatch(JSON.stringify(report), /shop-|Private|example\.test/);
});

test("restore drill reads a SQLite online backup, verifies the signed PDF and receipt, and fails on missing bytes", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "yesdoc-drill-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const source = new SqliteStore(join(home, "source.sqlite"));
  const docs = sqliteDocIndex(source.db);
  let code = "";
  const now = () => new Date("2026-12-01T12:00:00Z");
  const service = new SigningService({
    store: source,
    sealKey: fileSealKey({ dir: home }),
    sender: {
      send: async (m) => {
        code = m.code;
      },
    },
    now,
  });
  const input = sampleForSelf("fence", "2026-12-01")!;
  const acceptedAt = now().toISOString();
  const { docId } = await service.create(input);
  await docs.add(docId, acceptedAt, "business-1");
  await docs.recordDelivery(docId, { rev: 1, failed: [], attempted: ["s1"], acceptedAt });
  await docs.recordDelivery(docId, { rev: 1, failed: [], attempted: ["s1"], acceptedAt: "2026-12-12T00:00:00Z" });
  const { n } = await service.freeze(docId, 1, { group: { Scope: "plus" }, on: { extra: true }, ack: { "ack-terms": true } });
  const { challengeId } = await service.requestCode(docId, n);
  await service.sign(docId, {
    code,
    challengeId,
    typedName: "Erin McLeod",
    mark: [
      [
        [8, 8],
        [172, 164],
        [600, 44],
      ],
    ],
    agree: true,
  });
  await service.payStep(docId, "deposit", { method: "e-transfer" });
  await docs.recordDelivery(docId, { returned: true });
  const second = await service.create(input);
  await docs.add(second.docId, acceptedAt, "business-1");
  await docs.recordDelivery(second.docId, { rev: 1, failed: ["s1"], attempted: ["s1"] });
  // The signed version, receipt and failed invitation must still be audited
  // after a thousand new jobs, even when all timestamps are identical.
  for (let i = 0; i < 1000; i++) {
    const job = await service.create(input);
    await docs.add(job.docId, acceptedAt, "business-2");
  }
  const file = join(home, "restored.sqlite");
  await backup(source.db, file);
  source.close();
  const restored = new SqliteStore(file, { readOnly: true });
  const index = sqliteDocIndex(restored.db, { readOnly: true });
  const report = await launchReport(restored, index, Date.parse("2027-01-01"), true);
  assert.equal(report.activity.indexed, 1002);
  assert.equal(report.activity.withoutDeliveryRecord, 1000);
  assert.deepEqual(report.pilotActivation, {
    firstGroup: 0, waitlisted: 0, sent: 0, sentWithin5Minutes: 0, signed: 0, sentAgain: 0,
    reachedSigning: 0, requestedCode: 0, signedWithoutRecordedInvite: 0,
    draftStartedOnly: null, awaitingReviewOnly: null,
  });
  assert.deepEqual(report.audit, { versions: 1, sealed: 2 });
  assert.equal(report.retention.repeatedWithin30Days, 0);
  assert.equal(report.activity.needsRetry, 1);
  assert.equal(report.activity.selectedExtras, 1);
  assert.equal(report.activity.returnedAfterSigning, 1);
  assert.equal(report.activity.externalInvites, 1);
  assert.doesNotMatch(JSON.stringify(report), /Erin|McLeod|business-1|example\.test/);
  assert.throws(() => restored.db.exec("UPDATE blobs SET bytes=x'00'"), /readonly/);
  restored.close();
  const broken = new SqliteStore(file);
  broken.db.exec("DELETE FROM blobs WHERE sha256 IN (SELECT sha256 FROM seals)");
  await assert.rejects(launchReport(broken, sqliteDocIndex(broken.db), Date.now(), true), /Missing or altered/);
  broken.close();
});
