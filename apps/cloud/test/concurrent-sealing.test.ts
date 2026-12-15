import assert from "node:assert/strict";
import { sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { fileSealKey, sha256, SigningService, type SealKey } from "@yesdoc/core";
import { convexTest } from "convex-test";

import schema from "../convex/schema.ts";
import { ConvexStore, type ConvexCalls } from "../src/convex-store.ts";
import { meterKey } from "../src/sealing.ts";

test("two hosts completing the same signature use one paid operation and save one signed copy", async t => {
  const key = "concurrent-sealing-test-store-key";
  const previous = process.env.YESDOC_STORE_KEY;
  process.env.YESDOC_STORE_KEY = key;
  t.after(() => {
    if (previous === undefined) delete process.env.YESDOC_STORE_KEY;
    else process.env.YESDOC_STORE_KEY = previous;
  });
  const db = convexTest(schema, {
    "../convex/store.ts": () => import("../convex/store.ts"),
    "../convex/_generated/api.js": async () => ({}),
  }) as unknown as ConvexCalls;
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-sealing-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sealKey = fileSealKey({ dir: join(dir, "default") });
  const managed = await fileSealKey({ dir: join(dir, "provider") }).identity();
  let operations = 0;
  const provider: SealKey = { identity: async () => ({
    certificateChainPem: managed.certificateChainPem,
    async sign(data) {
      operations++;
      return sign("sha256", data, managed.privateKeyPem!);
    },
  }) };

  // Hold both requests until each has checked the same code against the same
  // frozen version. Neither can win simply because the other arrived late.
  const ready = Promise.withResolvers<void>();
  let waiting = 0;
  let code = "";
  const start = new Date().toISOString().slice(0, 10);
  function host() {
    const store = new ConvexStore(db, key);
    const service = new SigningService({
      store, sealKey, sender: { send: async message => { code = message.code; } },
      finalSealKey: meterKey(provider, store, { start, limit: 1000 }, async () => {}),
      useFinalSeal: async () => {
        if (++waiting === 2) ready.resolve();
        await ready.promise;
        return true;
      },
    });
    return { service, store };
  }
  const a = host(), b = host();
  const { docId } = await a.service.create({
    title: "Fence repair", date: start, currency: "CAD", taxBps: 0,
    from: { name: "Fencing Ltd." }, to: { name: "Jess" },
    items: [{ id: "labour", text: "Repair a gate", qty: 1, unitCents: 18000 }],
    signers: [{ id: "jess", name: "Jess", email: "jess@example.test" }],
  });
  await a.service.freeze(docId, 1);
  const { challengeId } = await a.service.requestCode(docId, 1);
  const input = { challengeId, code, typedName: "Jess", agree: true, mark: [[[10, 10], [200, 120], [400, 40]]] };
  const results = await Promise.allSettled([a.service.sign(docId, input), b.service.sign(docId, input)]);
  assert.equal(operations, 1, "the losing request must not incur a second charge");
  assert.deepEqual(results.map(r => r.status).sort(), ["fulfilled", "rejected"]);
  assert.match(results.find(r => r.status === "rejected")!.reason.message, /Refresh the page/);
  const winner = results.find(r => r.status === "fulfilled")!;
  const { service, store } = host();
  const pdf = await service.sealedPdf(docId);
  assert.equal(sha256(pdf), winner.value.sealed);
  const check = await service.check(pdf);
  assert.equal(check.seal, "intact");
  assert.equal(check.certificate, await service.finalSealCertificate());
  assert.equal(check.host?.n, 1);
  const { lines } = await service.audit(docId);
  assert.deepEqual(lines.filter(line => line.kind === "signed").map(line => line.data.sealed), [winner.value.sealed]);
  const { totals } = await store.usage();
  assert.equal(totals.agreements, 1);
  assert.equal(totals.paid, 1);
  assert.deepEqual(await store.sealTerm(start), { attempted: 1, returned: 1, errors: 0 });
});
