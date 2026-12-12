import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backup } from "node:sqlite";
import { fileSealKey, SigningService, SqliteStore } from "@yesdoc/core";
import { sqliteDocIndex } from "@yesdoc/demo/src/docs.ts";
import { sampleForSelf } from "@yesdoc/demo/src/home-examples.ts";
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
    typedName: "Barb McLeod",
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
  const file = join(home, "restored.sqlite");
  await backup(source.db, file);
  source.close();
  const restored = new SqliteStore(file, { readOnly: true });
  const index = sqliteDocIndex(restored.db, { readOnly: true });
  const report = await launchReport(restored, index, Date.parse("2027-01-01"), true);
  assert.deepEqual(report.audit, { versions: 1, sealed: 2 });
  assert.equal(report.retention.repeatedWithin30Days, 0);
  assert.equal(report.activity.needsRetry, 1);
  assert.equal(report.activity.selectedExtras, 1);
  assert.equal(report.activity.returnedAfterSigning, 1);
  assert.equal(report.activity.externalInvites, 1);
  assert.doesNotMatch(JSON.stringify(report), /Barb|McLeod|business-1|example\.test/);
  assert.throws(() => restored.db.exec("UPDATE blobs SET bytes=x'00'"), /readonly/);
  restored.close();
  const broken = new SqliteStore(file);
  broken.db.exec("DELETE FROM blobs WHERE sha256 IN (SELECT sha256 FROM seals)");
  await assert.rejects(launchReport(broken, sqliteDocIndex(broken.db), Date.now(), true), /Missing or altered/);
  broken.close();
});
