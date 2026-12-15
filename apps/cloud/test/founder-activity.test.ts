import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { fileSealKey, sampleListingPdf, SigningService } from "@yesdoc/core";
import { convexTest } from "convex-test";
import { ConvexStore, type ConvexCalls } from "../src/convex-store.ts";
import schema from "../convex/schema.ts";

const key = "only-for-this-fictional-tenant";
const owner = "account";
const day = (n: number) => new Date(Date.UTC(2026, 11, n, 12)).toISOString();
const email = "owner@service.example.test";
const previous = process.env.YESDOC_STORE_KEY;
process.env.YESDOC_STORE_KEY = key;
test.after(() => {
  if (previous === undefined) delete process.env.YESDOC_STORE_KEY;
  else process.env.YESDOC_STORE_KEY = previous;
});

async function host(t: TestContext) {
  const db = convexTest(schema, {
    "../convex/store.ts": () => import("../convex/store.ts"),
    "../convex/_generated/api.js": async () => ({}),
  }) as unknown as ConvexCalls;
  const store = new ConvexStore(db, key);
  const accounts = store.accounts(), docs = store.docIndex();
  await accounts.ensure({ id: owner, email, createdAt: day(1) });
  const dir = mkdtempSync(join(tmpdir(), "founder-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const service = new SigningService({ store, sealKey: fileSealKey({ dir }), demo: true, now: () => new Date(day(9)) });
  const read = () => docs.founderActivity!(owner, day(2), day(10));
  const send = (id: string, n: number) => docs.recordDelivery(id, { rev: 1, failed: [], attempted: ["a"], acceptedAt: day(n) });
  return { store, accounts, docs, service, read, send, db };
}

test("repeat use follows the first recorded invite on two distinct jobs, excluding earlier work, retries and failed mail", async t => {
  const { docs, store, read, send, db } = await host(t);
  await store.drafts().add({ id: "one", owner, at: day(3), rev: 1, input: { title: "Sensitive job" }, answers: {}, lit: [] });
  for (const [id, n] of [["old", 1], ["signed", 4], ["second", 6], ["later", 8]] as const) await docs.add(id, day(n), owner);
  await send("old", 1);
  await send("signed", 4);
  await send("signed", 5);
  await docs.recordDelivery("second", { rev: 1, failed: ["private-signer"], attempted: ["private-signer"] });
  await send("later", 11);
  const first = await read();
  assert.equal(first.draftAt, day(3));
  assert.equal(first.sentAt, day(4));
  assert.equal(first.repeatAt, undefined);
  assert.equal(first.failed, true);
  assert.doesNotMatch(JSON.stringify(first), /Sensitive|private-signer|example.test/);
  await docs.recordDelivery("second", { rev: 1, failed: [], attempted: ["private-signer"], acceptedAt: day(7) });
  const next = await read();
  assert.equal(next.repeatAt, day(7));
  assert.equal(next.failed, false);
  const other = new ConvexStore(db, "a-different-key-should-not-pass-guard");
  await assert.rejects(other.docIndex().founderActivity!(owner, day(2), day(10)), /not open/);
});

test("only fully signed electronic client jobs count, even when a link was shared manually", async t => {
  const { store, service, docs, read, send } = await host(t);
  const agreement = {
    title: "Confidential scope", date: day(9).slice(0, 10), currency: "CAD", taxBps: 0,
    from: { name: "Service", email }, to: { name: "Client" },
    items: [{ id: "day", text: "Clean up", qty: 1, unitCents: 10000 }],
    signers: [{ id: "a", email: "client@example.test", name: "Client" }],
  };
  async function sign(recipient: string, invite: boolean) {
    const { docId } = await service.create({ ...agreement, signers: [{ id: "a", name: "Client", email: recipient }] });
    await docs.add(docId, day(6), owner);
    if (invite) await send(docId, 8);
    const { n } = await service.freeze(docId, 1);
    const { challengeId, demoCode } = await service.requestCode(docId, n);
    await service.sign(docId, { challengeId, code: demoCode!, typedName: "Client", mark: [[[1, 1], [200, 90], [400, 55]]], agree: true });
  }
  await sign(email.toUpperCase(), false);
  const paper = await service.recordInPerson({
    recordedBy: "Operator",
    doc: { yesdoc: 1, title: agreement.title, from: agreement.from, to: agreement.to, signers: agreement.signers, date: agreement.date, currency:"CAD", parts:[{kind:"text",id:"scope",text:"Service"}], form: { pdf: await store.putBlob(await sampleListingPdf()), places: [], signedOnPaper: true } },
    signatures: [{ signerId: "a", typedName: "Client", signedAt: day(9) }],
  });
  await docs.add(paper.docId, day(9), owner);
  assert.equal((await read()).signedAt, undefined);
  await sign("client@example.test", false);
  const shared = await read();
  assert.equal(shared.signedAt, day(9));
  assert.equal(shared.sentAt, undefined);
  assert.equal(shared.signedWithoutInvite, true);
  await sign("second@example.test", true);
  const invited = await read();
  assert.equal(invited.sentAt, day(8));
  assert.equal(invited.repeatAt, undefined);
  assert.doesNotMatch(JSON.stringify(invited), /client@example|Confidential|Operator|second@example/);
});

test("a historical account needs a successful sign-in, while an exhausted code and over-limit histories stay explicit", async t => {
  const { accounts, read, docs, send } = await host(t);
  const link = { hash: "expired", email, createdAt: day(2), expiresAt: day(3), code: "correct" };
  await accounts.putLink(link);
  for (let i = 0; i < 5; i++) await accounts.useCode(email, "wrong", day(2));
  assert.equal((await read()).signedIn, false);
  await accounts.putLink({ ...link, hash: "good", createdAt: day(4), expiresAt: day(5) });
  assert.equal(await accounts.useLink("good", day(4)), email);
  assert.equal((await read()).signedIn, true);
  for (let i = 0; i < 40; i++) await docs.add("job" + i, day(6), owner);
  await send("job39", 6);
  await send("job38", 7);
  const activity = await read();
  assert.equal(activity.partial, true);
  assert.equal(activity.repeatAt, day(7));
});
