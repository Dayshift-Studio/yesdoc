// What every permissions store is held to: memory and SQLite here, Convex in apps/cloud.

import assert from "node:assert/strict";

import { suggestedRules } from "@yesdoc/core";

import type { PermissionRecord, Permissions } from "../src/permissions.ts";

export async function holdsPermissions(store: Permissions) {
  const record: PermissionRecord = {
    id: "perm-1",
    keyHash: "k1",
    holder: { name: "Maya Chen", email: "maya@example.com" },
    agent: { id: "key:abc", label: "Claude" },
    rules: suggestedRules("2026-12-03", "CAD"),
    createdAt: "2026-12-03T15:00:00.000Z",
  };
  await store.put(record);
  assert.deepEqual(await store.get("perm-1"), record);
  assert.deepEqual(await store.byKey("k1"), record);
  assert.equal(await store.byKey("k2"), undefined);

  const signed = { docId: "perm-1", n: 1, sealed: "a".repeat(64), at: "2026-12-03T15:05:00.000Z", proof: "A code sent to m***@example.com" };
  const picked = { ...record.rules, perAgreementCents: 10_000 };
  const active = await store.activate("perm-1", signed, picked);
  assert.deepEqual([active?.signed, active?.rules], [signed, picked]);
  // Signed once: a second signature doesn't replace the first.
  const again = await store.activate("perm-1", { ...signed, n: 2 }, record.rules);
  assert.deepEqual([again?.signed, again?.rules], [signed, picked]);

  const limits = { perMonthCents: 1_000, perSenderPerDay: 2 };
  const window = ["2026-12-01T00:00:00.000Z", "2026-12-02T16:00:00.000Z"] as const;
  const use = (id: string, senderKey: string, addsCents: number, at: string) => ({ id, permissionId: "perm-1", docId: `doc-${id}`, senderKey, addsCents, at });
  // Last month's uses count toward neither limit.
  assert.equal(await store.reserve(use("u0", "s1", 900, "2026-11-30T12:00:00.000Z"), limits, ...window), true);
  assert.equal(await store.reserve(use("u1", "s1", 400, "2026-12-03T10:00:00.000Z"), limits, ...window), true);
  assert.equal(await store.reserve(use("u2", "s1", 400, "2026-12-03T11:00:00.000Z"), limits, ...window), true);
  // A third from the same sender within 24 hours, and anything over the month, are refused.
  assert.equal(await store.reserve(use("u3", "s1", 10, "2026-12-03T12:00:00.000Z"), limits, ...window), false);
  assert.equal(await store.reserve(use("u4", "s2", 201, "2026-12-03T12:00:00.000Z"), limits, ...window), false);
  assert.equal(await store.reserve(use("u5", "s2", 200, "2026-12-03T12:00:00.000Z"), limits, ...window), true);
  assert.deepEqual(await store.usage("perm-1", "s1", ...window), { usedThisMonthCents: 1_000, fromSenderLast24h: 2 });
  await store.release("u2");
  assert.deepEqual(await store.usage("perm-1", "s1", ...window), { usedThisMonthCents: 600, fromSenderLast24h: 1 });
  assert.deepEqual((await store.uses("perm-1")).map((one) => one.id), ["u5", "u1", "u0"]);

  await store.revoke("perm-1", "2026-12-03T13:00:00.000Z");
  await store.revoke("perm-1", "2026-12-03T14:00:00.000Z");
  assert.equal((await store.get("perm-1"))?.revokedAt, "2026-12-03T13:00:00.000Z");
  // A revoked permission waiting for its signature is never made active.
  await store.put({ ...record, id: "perm-2", keyHash: "k2" });
  await store.revoke("perm-2", "2026-12-03T13:00:00.000Z");
  assert.equal((await store.activate("perm-2", signed, record.rules))?.signed, undefined);
}
