// What test/bundle.test.ts bundles the way build.ts bundles the function, PDF and mail libraries in
// later.js: a whole agreement on the cloud store, drawn, signed and sealed, a form read, a mailer made.

import { fileSealKey, mailerFromEnv, readForm, sampleListingPdf, SigningService } from "@yesdoc/core";
import { sampleDoc } from "@yesdoc/demo/src/draft-form.ts";
import { verifyPdf } from "@yesdoc/verify";
import { convexTest } from "convex-test";

import schema from "../convex/schema.ts";
import { ConvexStore, type ConvexCalls } from "../src/convex-store.ts";

export async function run(home: string, key: string) {
  process.env.YESDOC_STORE_KEY = key;
  const modules = { "../convex/store.ts": () => import("../convex/store.ts"), "../convex/_generated/api.js": async () => ({}) };
  const store = new ConvexStore(convexTest(schema, modules) as unknown as ConvexCalls, key);
  const service = new SigningService({ store, sealKey: fileSealKey({ dir: home }), demo: true, verifyUrl: "https://yesdoc.dev/check" });
  const { docId } = await service.create(sampleDoc("2026-12-01"));
  const answers = { group: { Package: "pkg-premium" }, choice: { "open-house": "no" }, field: { "list-date": "2026-12-10", keys: 2 }, ack: { "ack-costs": true } };
  const { n } = await service.freeze(docId, 1, answers);
  const version = await service.versionPdf(docId, n);
  const { challengeId, demoCode } = await service.requestCode(docId, n);
  await service.sign(docId, { challengeId, code: demoCode!, typedName: "Sam Rivera", mark: [[[10, 10], [200, 120], [400, 40]]], agree: true, client: {} });
  const sealed = await service.sealedPdf(docId);
  const form = await readForm(await sampleListingPdf());
  const mailer = mailerFromEnv({ YESDOC_SMTP_URL: "smtp://user:pass@127.0.0.1:2525", YESDOC_MAIL_FROM: "a@example.com" });
  return { version: version.length, sealed: (await verifyPdf(sealed)).status, places: form.spots.length, mailer: typeof mailer?.send };
}
