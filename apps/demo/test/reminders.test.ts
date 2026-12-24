// Reminders YesDoc sends by itself: turned on by the sender, sent by the daily run, stopped by a signature.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";

import { fileSealKey, mailCodeSender, memoryMailer, SigningService, SqliteStore } from "@yesdoc/core";

import { createApp } from "../src/app.ts";
import { memoryDocIndex, sqliteDocIndex } from "../src/docs.ts";
import { memoryProposals } from "../src/proposals.ts";
import { dueAfter, nextDue } from "../src/reminders.ts";
import { holdsReminders } from "./reminders-store.ts";

test("a due reminder goes to one run only in the local indexes", async () => {
  await holdsReminders(memoryDocIndex());
  await holdsReminders(sqliteDocIndex(new DatabaseSync(":memory:")));
});

test("the next one is counted from the last email and never set in the past", () => {
  const now = new Date("2026-12-10T18:00:00Z");
  assert.equal(dueAfter(now, 3), "2026-12-13T15:00:00.000Z");
  assert.equal(nextDue(now, 3, "2026-12-09T23:00:00Z"), "2026-12-12T15:00:00.000Z");
  assert.equal(nextDue(now, 3, "2026-11-01T00:00:00Z"), "2026-12-11T15:00:00.000Z");
  assert.equal(nextDue(new Date("2026-12-10T09:00:00Z"), 3, "2026-11-01T00:00:00Z"), "2026-12-10T15:00:00.000Z");
});

async function setup(t: TestContext, scheduleKey?: string) {
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-reminders-"));
  const store = new SqliteStore(":memory:");
  const server = createServer();
  t.after(() => { server.close(); store.close(); rmSync(dir, { recursive: true, force: true }); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const publicUrl = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  let at = new Date("2026-12-10T18:00:00Z");
  const now = () => at;
  const mailer = memoryMailer();
  const from = "Office <office@example.test>";
  const service = new SigningService({ store, now, sealKey: fileSealKey({ dir }), sender: mailCodeSender(mailer, { from }) });
  const connectorKey = "a-secret-just-for-this-local-test", docs = memoryDocIndex();
  const send = mailer.send.bind(mailer);
  let broken = false;
  mailer.send = async (message) => { if (broken) throw new Error("mail is down"); return send(message); };
  server.on("request", createApp({ service, store, demo: false, docs, businessKey: "a-local-business-key", connectorKey, publicUrl, now, links: { mailer, from }, proposals: memoryProposals(), scheduleKey, log: () => {} }));
  const call = async (name: string, args: object = {}) => {
    const response = await fetch(publicUrl + "/mcp", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + connectorKey },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    return (await response.json() as any).result;
  };
  const document = { yesdoc: 1 as const, title: "Deck repair", date: "2026-12-10", from: { name: "Half Light" }, to: { name: "Sam Okafor" }, currency: "CAD",
    signers: [{ id: "sam", name: "Sam Okafor", email: "sam@example.test" }],
    parts: [{ kind: "lines" as const, id: "work", items: [{ id: "deck", text: "Deck", qty: 1, unitCents: 420000 }] }] };
  const { proposalId } = (await call("propose_document", { document })).structuredContent;
  const { documentId } = (await call("send_document", { proposalId, to: ["sam@example.test"], totalCents: 420000 })).structuredContent;
  return {
    call, documentId, docs, service, mailer, publicUrl,
    set: (everyDays: number, more: object = {}) => call("set_reminders", { documentId, everyDays, confirmed: true, ...more }),
    run: (headers: Record<string, string> = {}) => fetch(publicUrl + "/scheduled/reminders", { headers }),
    to: (iso: string) => { at = new Date(iso); },
    breakMail: (yes: boolean) => { broken = yes; },
    reminders: () => mailer.sent.filter((one) => /^Reminder: /.test(one.subject)),
  };
}
const day = (n: number, hour = "15:20") => `2026-12-${String(n).padStart(2, "0")}T${hour}:00Z`;

test("reminders go out on the chosen days, once each, five at most", async (t) => {
  const { set, run, to, reminders, docs, documentId, call } = await setup(t);
  assert.equal((await set(3, { confirmed: false })).isError, true);
  for (const wrong of [1, 15, 2.5, -3]) assert.equal((await set(wrong)).isError, true, String(wrong));
  await run();
  assert.equal(reminders().length, 0, "nothing goes out unless the sender asks");
  assert.deepEqual((await set(3)).structuredContent.reminders, { on: true, everyDays: 3, next: "2026-12-13", left: 5 });
  assert.match((await call("list_documents")).content[0].text, /"next": "2026-12-13"/);
  assert.equal((await call("get_document", { documentId })).structuredContent.reminders.on, true);
  const sent: number[] = [];
  for (let n = 11; n <= 31; n++) {
    to(day(n));
    const before = reminders().length;
    await Promise.all([run(), run(), run()]);
    to(day(n, "17:20"));
    await run();
    assert.ok(reminders().length - before <= 1);
    if (reminders().length > before) sent.push(n);
  }
  assert.deepEqual(sent, [13, 16, 19, 22, 25]);
  assert.equal(reminders()[0]!.to, "sam@example.test");
  assert.equal(await docs.reminders(documentId), undefined);
});

test("a reminder the sender sends themselves moves the next one, and off means off", async (t) => {
  const { set, run, to, reminders, call, documentId } = await setup(t);
  await set(3);
  to(day(12));
  assert.equal((await call("send_reminder", { documentId, revision: 1, confirmed: true })).structuredContent.reminded, true);
  for (const n of [13, 14]) { to(day(n)); await run(); }
  assert.equal(reminders().length, 1);
  to(day(15));
  await run();
  assert.equal(reminders().length, 2);
  assert.deepEqual((await set(0)).structuredContent.reminders, { on: false });
  to(day(25));
  await run();
  assert.equal(reminders().length, 2);
});

test("nobody is chased once it is withdrawn, while they wait for an answer or at an address that failed", async (t) => {
  const one = await setup(t);
  await one.set(2);
  await one.service.withdraw(one.documentId, { reviewedHead: (await one.service.state(one.documentId)).head.hash });
  one.to(day(14));
  await one.run();
  assert.equal(one.reminders().length, 0);
  assert.equal(await one.docs.reminders(one.documentId), undefined);
  assert.equal((await one.set(2)).structuredContent.code, "closed");

  const two = await setup(t);
  await two.set(2);
  two.to(day(14));
  two.breakMail(true);
  await two.run();
  two.breakMail(false);
  for (const n of [15, 16, 17]) { two.to(day(n)); await two.run(); }
  assert.equal(two.reminders().length, 0);
  assert.match((await two.call("list_documents")).content[0].text, /"deliveryFailed": true/);
});

test("with a schedule key set, only the scheduler starts a run", async (t) => {
  const { run, set, to, reminders } = await setup(t, "a-key-for-the-scheduler");
  await set(2);
  to(day(14));
  assert.equal((await run()).status, 401);
  assert.equal((await run({ authorization: "Bearer nope" })).status, 401);
  assert.equal(reminders().length, 0);
  assert.equal((await run({ authorization: "Bearer a-key-for-the-scheduler" })).status, 200);
  assert.equal(reminders().length, 1);
});

test("the sender turns them on and off on the page", async (t) => {
  const { publicUrl, documentId, docs } = await setup(t);
  const login = await fetch(publicUrl + "/business/signin", { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", origin: publicUrl }, body: "key=a-local-business-key" });
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const page = `${publicUrl}/business/d/${documentId}`;
  const post = (every: string) => fetch(page + "/reminders", { method: "POST", redirect: "manual", headers: { cookie, origin: publicUrl, "content-type": "application/x-www-form-urlencoded" }, body: "every=" + every });
  assert.equal((await post("7")).status, 303);
  assert.equal((await docs.reminders(documentId))?.every, 7);
  const shown = await (await fetch(page, { headers: { cookie } })).text();
  assert.match(shown, /<option value="7" selected>Every week/);
  assert.match(shown, /Next Dec 17, 2026, until it’s signed/);
  assert.equal((await post("90")).status, 400);
  assert.equal((await post("0")).status, 303);
  assert.equal(await docs.reminders(documentId), undefined);
});
