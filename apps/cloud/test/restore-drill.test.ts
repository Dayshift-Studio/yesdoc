import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { fileSealKey, memoryMailer, pemSealKey, SigningService, SqliteStore } from "@yesdoc/core";
import { sqliteAccounts, type Account } from "@yesdoc/demo/src/accounts.ts";
import { createApp } from "@yesdoc/demo/src/app.ts";
import { recordCopy } from "@yesdoc/demo/src/copy-delivery.ts";
import { sqliteDocIndex } from "@yesdoc/demo/src/docs.ts";
import { sampleForSelf } from "@yesdoc/demo/src/home-examples.ts";
import { joinPilot, PILOT_LIMIT, pilotEntries } from "@yesdoc/demo/src/pilot.ts";

const now = () => new Date("2025-12-01T12:00:00Z");

function verify(file: string) {
  const cli = fileURLToPath(new URL("../report.ts", import.meta.url));
  return spawnSync(process.execPath, ["--no-warnings", cli, "--sqlite", file, "--verify-restore"], {
    encoding: "utf8", env: {}, timeout: 30_000,
  });
}

// Read the recovered key explicitly. A missing key must never generate a new identity.
function openArchive(store: SqliteStore, key: string) {
  return new SigningService({
    store, now, sealKey: pemSealKey(readFileSync(key, "utf8")),
    sender: { send: async () => assert.fail("Archive verification must not send mail") },
  });
}

test("a disk backup restores signed agreements, receipts, account boundaries and pilot order", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "yesdoc-recovery-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const file = join(home, "restored.sqlite");
  const source = new SqliteStore(join(home, "source.sqlite"));
  const accounts = sqliteAccounts(source.db);
  const docs = sqliteDocIndex(source.db);
  const acceptedAt = now().toISOString();
  const key = fileSealKey({ dir: join(home, "source-key") });
  let code = "";
  const service = new SigningService({
    store: source, now, sealKey: key,
    sender: { send: async (message) => { code = message.code; } },
  });

  const members: Account[] = [];
  for (let i = 0; i <= PILOT_LIMIT; i++) {
    const account = await accounts.ensure({ id: "office-" + i, email: `office-${i}@example.test`, createdAt: "2025-11-30T12:00:00Z" });
    members.push(account);
    await joinPilot(source, account.id, i ? "solo" : "business", now());
  }
  const roster = await pilotEntries(source);
  assert.equal(roster.filter(row => row.status === "pilot").length, PILOT_LIMIT);
  assert.equal(roster.at(-1)?.status, "waitlist");
  const { docId } = await service.create(sampleForSelf("fence", acceptedAt.slice(0, 10))!);
  await docs.add(docId, acceptedAt, "office-0");
  await docs.recordDelivery(docId, { rev: 1, attempted: ["s1"], failed: [], acceptedAt });
  const version = await service.freeze(docId, 1, { group: { Scope: "plus" }, on: { extra: true }, ack: { "ack-terms": true } });
  const { challengeId } = await service.requestCode(docId, version.n);
  const signed = await service.sign(docId, {
    code, challengeId, typedName: "Erin McLeod", mark: [[[8, 8], [172, 164], [600, 44]]], agree: true,
  });
  const delivery = { n: version.n, slot: "s0", sealed: signed.sealed };
  await recordCopy(source, docId, delivery, "unconfirmed", now);
  await recordCopy(source, docId, { ...delivery, retry: 1 }, "accepted", now);
  const deposit = await service.payStep(docId, "deposit", { method: "e-transfer" });
  const second = await service.create(sampleForSelf("web", acceptedAt.slice(0, 10))!);
  await docs.add(second.docId, acceptedAt, "office-1");

  const certificate = await service.sealCertificate();
  const original = await service.sealedPdf(docId);
  const receipt = await service.statementPdf(docId, "receipt", deposit.p);
  const history = await service.record(docId);
  const restoredKey = join(home, "recovered.pem");
  await backup(source.db, file);
  copyFileSync(join(home, "source-key", "seal.pem"), restoredKey);
  source.close();
  const report = verify(file);
  assert.equal(report.status, 0, report.stderr);
  const summary = JSON.parse(report.stdout);
  assert.deepEqual(summary.audit, { versions: 1, sealed: 2 });
  assert.equal(summary.activity.indexed, 2);
  assert.equal(summary.activity.signed, 1);

  const store = new SqliteStore(file, { readOnly: true });
  try {
    const restored = openArchive(store, restoredKey);
    assert.equal(await restored.sealCertificate(), certificate);
    assert.deepEqual(await restored.record(docId), history);
    assert.equal((await store.getVersion(docId, version.n))?.fingerprint, version.fingerprint);
    assert.equal((await restored.version(docId, version.n)).totalCents, 495000);
    const due = await restored.obligations(docId);
    assert.deepEqual(due?.steps.map(s => [s.id, s.cents, s.leftCents]), [
      ["deposit", 123750, 0], ["balance", 371250, 371250],
    ]);
    for (const [bytes, expected, digest] of [
      [await restored.sealedPdf(docId), original, signed.sealed],
      [await restored.statementPdf(docId, "receipt", deposit.p), receipt, deposit.sealed],
    ] as const) {
      assert.deepEqual(bytes, expected);
      const check = await restored.check(bytes);
      assert.equal(check.sha256, digest);
      assert.equal(check.seal, "intact");
      assert.equal(check.certificate, certificate);
      assert.equal(check.sealedByThisInstall, true);
      assert.equal(check.host?.n, version.n);
    }
    assert.deepEqual(await pilotEntries(store), roster);
    const index = sqliteDocIndex(store.db, { readOnly: true });
    assert.deepEqual(await index.list(10, "office-0"), [docId]);
    assert.deepEqual(await index.list(10, "office-1"), [second.docId]);
  } finally {
    store.close();
  }

  await t.test("each business can sign back in and open only its own business page", async () => {
    // Sign-ins consume codes. Exercise them on a disposable, writable copy.
    const path = join(home, "sandbox.sqlite");
    copyFileSync(file, path);
    const sandbox = new SqliteStore(path);
    const mailer = memoryMailer();
    const server = createServer();
    try {
      const accounts = sqliteAccounts(sandbox.db);
      for (const member of members) assert.deepEqual(await accounts.get(member.id), member);
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const publicUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const app = createApp({
        publicUrl, now, demo: false, businessKey: "offline-recovery-drill",
        store: sandbox, docs: sqliteDocIndex(sandbox.db), accounts,
        links: { mailer, from: "host@example.test" },
        service: openArchive(sandbox, restoredKey),
        fetch: async () => assert.fail("The restored app must not make external requests"),
      });
      server.on("request", app);
      const signIn = (body: Record<string, string>) => fetch(publicUrl + "/business/signin", {
        method: "POST", redirect: "manual", body: new URLSearchParams(body),
      });
      for (const [email, own, other] of [
        ["office-0@example.test", docId, second.docId],
        ["office-1@example.test", second.docId, docId],
      ] as const) {
        assert.equal((await signIn({ email })).status, 200);
        const message = mailer.sent.at(-1);
        assert.ok(message);
        assert.equal(message.to, email);
        const code = message.subject.match(/\b\d{6}\b/)?.[0];
        assert.ok(code);
        const response = await signIn({ email, code });
        assert.equal(response.status, 303);
        const cookie = response.headers.getSetCookie()[0]!.split(";")[0]!;
        const page = (id: string) => fetch(`${publicUrl}/business/d/${id}`, { redirect: "manual", headers: { cookie } });
        assert.equal((await page(own)).status, 200);
        assert.equal((await page(other)).status, 404);
      }
      for (const [url, bytes] of [["sealed.pdf", original], [`receipt/${deposit.p}.pdf`, receipt]] as const) {
        const download = await fetch(`${publicUrl}/d/${docId}/${url}`, { redirect: "manual" });
        assert.equal(download.status, 200);
        assert.deepEqual(new Uint8Array(await download.arrayBuffer()), bytes);
      }
    } finally {
      server.close();
      sandbox.close();
    }
  });

  const expectFailure = (broken: string) => {
    const failed = verify(broken);
    assert.equal(failed.status, 2);
    assert.equal(failed.stdout, "");
    assert.match(failed.stderr, /Report unavailable/);
    assert.doesNotMatch(failed.stderr, /office-|example\.test|Erin|McLeod/);
    assert.ok(!failed.stderr.includes(docId));
  };
  // Append valid chain entries that point to the wrong sealed record.
  for (const [fault, id, copy] of [
    ["another agreement", second.docId, delivery],
    ["another version", docId, { ...delivery, n: version.n + 1 }],
    ["a receipt", docId, { ...delivery, sealed: deposit.sealed }],
  ] as const) {
    await t.test("restore command rejects a signed copy referring to " + fault, async () => {
      const broken = join(home, fault + ".sqlite");
      copyFileSync(file, broken);
      const damage = new SqliteStore(broken);
      try {
        await recordCopy(damage, id, copy, "accepted", now);
      } finally {
        damage.close();
      }
      expectFailure(broken);
    });
  }
  for (const [fault, sql, id] of [
    ["missing-version", "DELETE FROM versions WHERE doc_id = ?", docId],
    ["altered-agreement", "UPDATE blobs SET bytes = zeroblob(length(bytes)) WHERE sha256 = ?", signed.sealed],
    ["missing-receipt", "DELETE FROM blobs WHERE sha256 = ?", deposit.sealed],
    ["broken-delivery chain", "DELETE FROM log WHERE doc_id = ? AND seq = 1", "host:copies:" + docId],
    ["incorrect-seal version", "UPDATE seals SET n = n + 1 WHERE sha256 = ?", signed.sealed],
  ] as const) {
    await t.test(`restore command detects ${fault.replace("-", " ")}`, () => {
      const broken = join(home, fault + ".sqlite");
      copyFileSync(file, broken);
      const damage = new DatabaseSync(broken);
      try {
        assert.equal(damage.prepare(sql).run(id).changes, 1);
      } finally {
        damage.close();
      }
      expectFailure(broken);
    });
  }
});
