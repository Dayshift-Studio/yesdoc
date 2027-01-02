// Reminders YesDoc sends by itself: turned on by the sender, sent by the daily run, stopped by a signature.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";

import { fileSealKey, mailCodeSender, memoryMailer, SigningService, SqliteStore } from "@yesdoc/core";

import { termReviews } from "../../../packages/core/src/term-actions.ts";
import { createApp } from "../src/app.ts";
import { cameBack, invitationRound, updateDelivery } from "../src/delivery.ts";
import { memoryDocIndex, sqliteDocIndex } from "../src/docs.ts";
import { memoryProposals } from "../src/proposals.ts";
import { dueAfter, nextDue } from "../src/reminders.ts";
import { holdsPayReminders, holdsReminders, holdsTermDates, holdsUnsigned } from "./reminders-store.ts";

test("a partial retry or another bounce preserves earlier signers’ provider keys across an upgrade", () => {
  const old = { rev: 2, failed: ["first", "second"], bounces: 2 };
  const next = (row: ReturnType<typeof updateDelivery>, id: string) => invitationRound(row, 2, id, false);
  assert.equal(next(old, "second"), 2);
  const retried = updateDelivery(old, { rev: 2, attempted: ["first"], rounds: [{ signer: "first", round: 2 }], failed: [] });
  assert.deepEqual(retried.failed, ["second"]);
  assert.equal(next(retried, "second"), 2, "never reuse the first, already returned invitation");
  const newer = updateDelivery(old, { rev: 2, bounced: "third", at: 100 });
  assert.equal(next(newer, "second"), 2, "another signer’s failure must not change the retry key");
  assert.equal(next(newer, "third"), 1);
  assert.equal(next(newer, "fourth"), 0);
  assert.equal(cameBack(newer, "third"), true);
  assert.equal(cameBack(newer, "second"), false, "an old shared count does not prove which email came back");
  assert.equal(cameBack(old, "first"), false);
  assert.equal(invitationRound(newer, 3, "second", false), 0, "new revision");
  const legacyReceipt = updateDelivery(old, { rev: 2, attempted: ["first", "second"], failed: [] });
  assert.deepEqual(legacyReceipt.failed, [], "in-flight receipts without per-signer rounds still clear the old failures");
});

test("a due reminder goes to one run only in the local indexes", async () => {
  await holdsReminders(memoryDocIndex());
  await holdsReminders(sqliteDocIndex(new DatabaseSync(":memory:")));
  await holdsPayReminders(memoryDocIndex());
  await holdsPayReminders(sqliteDocIndex(new DatabaseSync(":memory:")));
  await holdsUnsigned(memoryDocIndex());
  await holdsUnsigned(sqliteDocIndex(new DatabaseSync(":memory:")));
  await holdsTermDates(memoryDocIndex());
  await holdsTermDates(sqliteDocIndex(new DatabaseSync(":memory:")));
});

test("the next one is counted from the last email and never set in the past", () => {
  const now = new Date("2026-12-10T18:00:00Z");
  assert.equal(dueAfter(now, 3), "2026-12-13T15:00:00.000Z");
  assert.equal(nextDue(now, 3, "2026-12-09T23:00:00Z"), "2026-12-12T15:00:00.000Z");
  assert.equal(nextDue(now, 3, "2026-11-01T00:00:00Z"), "2026-12-11T15:00:00.000Z");
  assert.equal(nextDue(new Date("2026-12-10T09:00:00Z"), 3, "2026-11-01T00:00:00Z"), "2026-12-10T15:00:00.000Z");
});

const samSigner = { id: "sam", name: "Sam Okafor", email: "sam@example.test" };
const kitSigner = { id: "kit", name: "Kit Wells", email: "kit@example.test" };

const HOOK = "whsec_" + Buffer.from("a-webhook-secret-for-tests").toString("base64");

async function setup(t: TestContext, scheduleKey?: string, parts: object[] = [], signers: (typeof samSigner & { order?: number })[] = [samSigner], more: object = {}) {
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
  server.on("request", createApp({ service, store, demo: false, docs, businessKey: "a-local-business-key", connectorKey, publicUrl, now, links: { mailer, from }, proposals: memoryProposals(), scheduleKey, mailHookSecret: HOOK, log: () => {} }));
  const call = async (name: string, args: object = {}) => {
    const response = await fetch(publicUrl + "/mcp", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + connectorKey },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    return (await response.json() as any).result;
  };
  const document = { yesdoc: 1 as const, title: "Deck repair", date: "2026-12-10", from: { name: "Half Light" }, to: { name: "Sam Okafor" }, currency: "CAD",
    signers,
    parts: [{ kind: "lines" as const, id: "work", items: [{ id: "deck", text: "Deck", qty: 1, unitCents: 420000 }] }, ...parts], ...more };
  const { proposalId } = (await call("propose_document", { document })).structuredContent;
  const { documentId } = (await call("send_document", { proposalId, to: signers.map(s => s.email), totalCents: 420000 })).structuredContent;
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

test("automatic reminders still stop after five if the worker stops after sending", async t => {
  const k = await setup(t);
  await k.set(2);
  const settle = k.docs.settleReminders.bind(k.docs);
  let atStart = 0, activeAfterFive: boolean | undefined;
  // Model stopping after the mail service accepted a round. The worker
  // cannot undo that email or rely on any more local writes that day.
  k.docs.settleReminders = async (...args) => {
    if (k.reminders().length !== atStart) throw new Error("worker stopped after sending");
    return settle(...args);
  };
  for (let n = 12; n <= 30; n++) {
    k.to(day(n));
    atStart = k.reminders().length;
    await k.run();
    if (k.reminders().length === 5 && activeAfterFive === undefined) {
      const view = await k.call("get_document", { documentId: k.documentId });
      activeAfterFive = view.structuredContent.reminders.on;
    }
  }
  assert.equal(k.reminders().length, 5);
  assert.equal(activeAfterFive, false);
  assert.equal(await k.docs.reminders(k.documentId), undefined);
});

test("a reminder the sender sends themselves moves the next one, and off means off", async (t) => {
  const { set, run, to, reminders, call, documentId } = await setup(t);
  await set(3);
  to(day(12));
  assert.equal((await call("send_reminder", { documentId, revision: 1, confirmed: true })).structuredContent.reminded, true);
  assert.equal((await call("get_document", { documentId })).structuredContent.reminders.next, "2026-12-15");
  assert.match((await call("list_documents")).content[0].text, /"next": "2026-12-15"/);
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

const PAYMENTS = [{ kind: "schedule", id: "money", steps: [
  { id: "deposit", text: "Deposit", cents: 100000, due: { date: "2026-12-14" } },
  { id: "balance", text: "Balance", rest: true, due: { date: "2026-12-20" } },
] }];

async function signedSetup(t: TestContext, parts: object[] = PAYMENTS) {
  const it = await setup(t, undefined, parts);
  const { service, documentId, mailer } = it;
  const { n } = await service.freeze(documentId, 1);
  const { challengeId } = await service.requestCode(documentId, n);
  const code = /\b\d{6}\b/.exec(mailer.sent.at(-1)!.text)![0];
  const sign = () => service.sign(documentId, { challengeId, code, typedName: "Sam Okafor", mark: [[[10, 10], [200, 120]]], agree: true });
  const pay = (more: object = {}) => it.call("set_payment_reminders", { documentId, on: true, confirmed: true, ...more });
  const mails = () => mailer.sent.filter((one) => /: Payment (reminder|overdue), /.test(one.subject));
  /** Runs every day from one to the next, three times over, and says which days had mail. */
  const days = async (from: number, to: number) => {
    const sent: [number, string][] = [];
    for (let n = from; n <= to; n++) {
      it.to(day(n));
      const before = mails().length;
      await Promise.all([it.run(), it.run(), it.run()]);
      for (const one of mails().slice(before)) sent.push([n, one.subject]);
    }
    return sent;
  };
  return { ...it, sign, pay, mails, days };
}

test("payment reminders go before a payment is due and after, and stop once it is recorded", async (t) => {
  const { sign, pay, days, mails, call, documentId, docs, service } = await signedSetup(t);
  assert.equal((await pay()).structuredContent.code, "unsigned");
  await sign();
  const asked = await pay({ confirmed: false });
  assert.deepEqual(asked.structuredContent.paymentReminders, { on: false, next: "2026-12-11" });
  assert.equal(await docs.payReminders.get(documentId), undefined, "asking changes nothing");
  assert.deepEqual((await pay()).structuredContent.paymentReminders, { on: true, next: "2026-12-11" });
  assert.deepEqual((await call("get_document", { documentId })).structuredContent.paymentReminders, { on: true, next: "2026-12-11" });

  assert.deepEqual(await days(11, 16), [[11, "Half Light: Payment reminder, $1,000.00"], [15, "Half Light: Payment overdue, $1,000.00"]]);
  assert.equal(mails()[0]!.to, "sam@example.test");
  assert.match(mails()[0]!.text, /Deposit: \$1,000\.00, due Dec 14, 2026\./);
  assert.match(mails()[1]!.text, /Deposit: \$1,000\.00, was due Dec 14, 2026\./);

  await service.payStep(documentId, "deposit", { method: "e-transfer", paidOn: "2026-12-16" });
  assert.deepEqual(await days(17, 22), [[17, "Half Light: Payment reminder, $3,200.00"], [21, "Half Light: Payment overdue, $3,200.00"]]);
  await service.payStep(documentId, "balance", { method: "cheque", paidOn: "2026-12-22" });
  assert.deepEqual(await days(23, 31), []);
  assert.equal(await docs.payReminders.get(documentId), undefined, "they end once everything is paid");
  assert.equal((await pay()).structuredContent.code, "paid");
});

test("missed days are caught up in one email, and off means off", async (t) => {
  const { sign, pay, days, mails } = await signedSetup(t);
  await sign();
  await pay();
  assert.deepEqual(await days(19, 20), [[19, "Half Light: Payment overdue, $1,000.00"]]);
  assert.match(mails()[0]!.text, /Deposit: .*was due Dec 14[\s\S]*Balance: \$3,200\.00, due Dec 20/);
  await pay({ on: false });
  assert.deepEqual(await days(21, 28), []);
});

test("a payment reminder that couldn't be sent is said to the sender, and never repeated", async (t) => {
  const { sign, pay, days, breakMail, call, documentId } = await signedSetup(t);
  await sign();
  await pay();
  breakMail(true);
  await days(11, 11);
  breakMail(false);
  assert.deepEqual(await days(12, 14), []);
  assert.equal((await call("get_document", { documentId })).structuredContent.paymentReminders.failed, true);
  assert.equal((await days(15, 15)).length, 1);
  assert.equal((await call("get_document", { documentId })).structuredContent.paymentReminders.failed, undefined);
});

test("an invoice sent later is reminded about too", async (t) => {
  const { sign, pay, days, service, documentId } = await signedSetup(t, []);
  await sign();
  assert.deepEqual((await pay()).structuredContent.paymentReminders, { on: true });
  assert.deepEqual(await days(11, 12), []);
  await service.invoice(documentId, { amountCents: 50000, due: "2026-12-16" });
  assert.deepEqual(await days(13, 18), [[13, "Half Light: Payment reminder, $500.00"], [17, "Half Light: Payment overdue, $500.00"]]);
});

test("the sender turns payment reminders on and off on the page", async (t) => {
  const { publicUrl, documentId, docs, sign } = await signedSetup(t);
  await sign();
  const login = await fetch(publicUrl + "/business/signin", { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", origin: publicUrl }, body: "key=a-local-business-key" });
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const page = `${publicUrl}/business/d/${documentId}`;
  const read = async () => (await fetch(page, { headers: { cookie } })).text();
  const post = (on: string) => fetch(page + "/payment-reminders", { method: "POST", redirect: "manual", headers: { cookie, origin: publicUrl, "content-type": "application/x-www-form-urlencoded" }, body: "on=" + on });
  assert.match(await read(), /Remind about payments/);
  assert.equal((await post("1")).status, 303);
  assert.match(await read(), /Payment reminders are on[\s\S]*Next Dec 11, 2026/);
  assert.equal((await post("0")).status, 303);
  assert.equal(await docs.payReminders.get(documentId), undefined);
});

test("a combined reminder cannot call the future balance overdue", async t => {
  const parts = structuredClone(PAYMENTS);
  parts[0]!.steps[1]!.due.date = "2026-12-24";
  const k = await signedSetup(t, parts);
  await k.sign();
  await k.pay();
  const sent = await k.days(11, 21);
  const subjects = sent.filter(([n]) => n === 21).map(([, subject]) => subject);
  assert.deepEqual(subjects, ["Half Light: Payment overdue, $1,000.00"]);
  assert.match(k.mails().at(-1)!.text, /Deposit: .*was due Dec 14[\s\S]*Balance: \$3,200.00, due Dec 24/);
});

test("previewing an active payment reminder plan reports its real status", async t => {
  const k = await signedSetup(t);
  await k.sign();
  await k.pay();
  const before = await k.docs.payReminders.get(k.documentId);
  const active = await k.pay({ confirmed: false });
  assert.deepEqual(active.structuredContent.paymentReminders, { on: true, next: "2026-12-11" });
  assert.doesNotMatch(JSON.stringify(active), /Turn them on|Not on yet/);
  assert.deepEqual(await k.docs.payReminders.get(k.documentId), before);
  await k.days(11, 27);
  const preview = await k.pay({ confirmed: false });
  const again = await k.pay();
  for (const result of [preview, again, await k.call("get_document", { documentId: k.documentId })]) {
    assert.deepEqual(result.structuredContent.paymentReminders, { on: true, exhausted: true });
  }
  assert.match(preview.content[0].text, /No more reminders/);
  assert.equal(preview.structuredContent.overdue.length, 2);
  assert.equal((await k.days(28, 31)).length, 0);
});

test("a slow reminder in chat blocks duplicates from chat, the page and the scheduler", async t => {
  const k = await setup(t);
  await k.set(2);
  k.to(day(13));
  const headers = { origin: k.publicUrl, "content-type": "application/x-www-form-urlencoded" };
  const login = await fetch(k.publicUrl + "/business/signin", { method: "POST", redirect: "manual", headers, body: "key=a-local-business-key" });
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const send = k.mailer.send.bind(k.mailer);
  const ready = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  k.mailer.send = async mail => { ready.resolve(); await finish.promise; return send(mail); };
  const press = () => k.call("send_reminder", { documentId: k.documentId, revision: 1, confirmed: true });
  const first = press();
  await ready.promise;
  // No provider acknowledgement yet, just a reservation.
  k.mailer.send = send;
  try {
    const [again, page] = await Promise.all([press(), fetch(`${k.publicUrl}/business/d/${k.documentId}/send`, {
      method: "POST", headers: { ...headers, cookie }, redirect: "manual", body: "rev=1",
    }), k.run()]);
    assert.equal(again.structuredContent.code, "too_soon");
    assert.match(page.headers.get("location")!, /reminder-wait/);
    assert.equal(k.reminders().length, 0);
  } finally { finish.resolve(); }
  assert.equal((await first).structuredContent.reminded, true);
  assert.equal(k.reminders().length, 1);
  assert.match(k.reminders()[0]!.idempotencyKey!, /^[a-f0-9]{64}$/);
});

test("a second signer sees the price selected while the first reminder was going out", async t => {
  const extra = { kind: "lines", id: "extra", items: [
    { id: "rail", kind: "optional", text: "Add railing", unitCents: 60000, qty: 1 },
  ] };
  const k = await setup(t, undefined, [extra], [samSigner, kitSigner]);
  await k.set(2);
  k.to(day(12));
  const send = k.mailer.send.bind(k.mailer);
  k.mailer.send = async mail => {
    await send(mail);
    if (mail.to === samSigner.email) await k.service.freeze(k.documentId, 1, { on: { rail: true } });
  };
  await k.run();
  const [first, second] = k.reminders();
  assert.match(first!.text, /Starting total: \$4,200\.00/);
  assert.match(second!.text, /Total: \$4,800\.00/);
  assert.match(second!.html!, /\$4,800\.00/);
  assert.doesNotMatch(second!.html! + second!.text, /\$4,200|Starting total/);
});

test("cancelling while a new price loads stops the remaining reminders", async t => {
  const k = await setup(t, undefined, [], [samSigner, kitSigner]);
  await k.set(2);
  k.to(day(12));
  const send = k.mailer.send.bind(k.mailer);
  k.mailer.send = async mail => {
    await send(mail);
    if (mail.to !== samSigner.email) return;
    await k.service.freeze(k.documentId, 1);
    const version = k.service.version.bind(k.service);
    k.service.version = async (...args) => {
      await k.set(0);
      return version(...args);
    };
  };
  await k.run();
  assert.deepEqual(k.reminders().map(mail => mail.to), [samSigner.email]);
  assert.equal(await k.docs.reminders(k.documentId), undefined);
});

test("turning reminders off mid-send stops the remaining recipients", async t => {
  const k = await setup(t, undefined, [], [samSigner, kitSigner]);
  await k.set(2);
  k.to(day(13));
  const send = k.mailer.send.bind(k.mailer);
  k.mailer.send = async mail => { await send(mail); await k.set(0); };
  await k.run();
  assert.deepEqual(k.reminders().map(m => m.to), [samSigner.email]);
  assert.equal(await k.docs.reminders(k.documentId), undefined);
});

test("disabling reminders after the batch is claimed stops unsent mail", async t => {
  const k = await setup(t);
  await k.set(2);
  k.to(day(13));
  const claim = k.docs.claimReminders.bind(k.docs);
  k.docs.claimReminders = async (...args) => {
    const rows = await claim(...args);
    if (rows.length) await k.set(0);
    return rows;
  };
  await k.run();
  assert.equal(await k.docs.reminders(k.documentId), undefined);
  assert.equal(k.reminders().length, 0);
});

async function businessPage(k: Awaited<ReturnType<typeof setup>>) {
  const headers = { origin: k.publicUrl, "content-type": "application/x-www-form-urlencoded" };
  const login = await fetch(k.publicUrl + "/business/signin", { method: "POST", redirect: "manual", headers, body: "key=a-local-business-key" });
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const page = `${k.publicUrl}/business/d/${k.documentId}`;
  return {
    read: async () => (await fetch(page, { headers: { cookie } })).text(),
    post: (action: string, body: string) => fetch(page + "/" + action, { method: "POST", headers: { ...headers, cookie }, redirect: "manual", body }),
  };
}

test("scheduled signing reminders pause on a change of recipient", async t => {
  const k = await setup(t);
  await k.set(2);
  const { doc } = await k.service.doc(k.documentId);
  const page = await businessPage(k);
  assert.match(await page.read(), /name="rev" value="1"/);
  await k.service.revise(k.documentId, { ...doc, signers: [kitSigner] }, "New signer");
  assert.equal((await page.post("reminders", "every=3&rev=1")).status, 409);
  assert.match(await page.read(), /Signing reminders[\s\S]*To kit@example.test/);
  for (const more of [{}, { revision: 1 }]) assert.equal((await k.set(2, more)).structuredContent.code, "changed");
  assert.equal((await k.call("get_document", { documentId: k.documentId })).structuredContent.reminders.on, false);
  assert.doesNotMatch((await k.call("list_documents")).content[0].text, /"reminders":/);
  k.to(day(13));
  await k.run();
  assert.deepEqual(k.reminders().map(m => m.to), []);
  assert.equal(await k.docs.reminders(k.documentId), undefined);
  assert.equal((await k.set(2, { revision: 2 })).structuredContent.reminders.on, true);
  k.to(day(15));
  await k.run();
  assert.deepEqual(k.reminders().map(m => m.to), [kitSigner.email]);
});

test("a signing reminder plan ends with the proposed change, even if the next one has the same signer", async t => {
  const k = await signedSetup(t);
  await k.sign();
  const { doc } = await k.service.doc(k.documentId);
  const id = k.documentId;
  await k.service.proposeChange(id, { ...doc, title: "First option" }, "Later start");
  await k.set(2, { revision: 2 });
  await k.service.revise(id, { ...doc, title: "First option, revised" }, "Clarified the date");
  const status = async () => (await k.call("get_document", { documentId: id })).structuredContent.reminders.on;
  assert.equal(await status(), true, "editing the same change keeps the approved schedule");
  await k.service.withdrawChange(id);
  await k.service.proposeChange(id, { ...doc, title: "Different option" }, "Different work");
  k.to(day(13));
  const inherited = await status();
  await k.run();
  assert.deepEqual({ inherited, emails: k.reminders().length }, { inherited: false, emails: 0 });
  await k.set(2, { revision: 4 });
  k.to(day(15));
  await k.run();
  assert.equal(k.reminders().length, 1, "the new change can have reminders of its own");
});

test("an old sender tab cannot withdraw a newer change or discard a newly reviewed version", async t => {
  const k = await signedSetup(t);
  await k.sign();
  const { service, documentId: id } = k;
  const { doc, state } = await service.doc(id);
  const page = await businessPage(k);
  await service.proposeChange(id, { ...doc, title: "First option" }, "Later start");
  const first = (await service.state(id)).head.hash;
  await service.withdrawChange(id);
  await service.proposeChange(id, { ...doc, title: "Second option" }, "Different work");
  const second = (await service.state(id)).head.hash;
  const stale = await page.post("withdraw", "changeHead=" + first);
  assert.equal(stale.status, 409);
  assert.match(await stale.text(), /Second option/);
  assert.equal((await page.post("withdraw", "")).status, 409);
  assert.equal((await service.state(id)).head.hash, second);
  await service.freeze(id, 3);
  assert.equal((await page.post("withdraw", "changeHead=" + second)).status, 409);
  const open = await service.state(id);
  assert.equal(open.change?.k, 2);
  assert.ok((await page.read()).includes(`name="changeHead" value="${open.head.hash}"`));
  assert.equal((await page.post("withdraw", "changeHead=" + open.head.hash)).status, 303);
  const restored = await service.state(id);
  assert.equal(restored.change, undefined);
  assert.equal(restored.signed?.sealed, state.signed?.sealed);
});

test("payment reminders need fresh consent for a new audience", async t => {
  const k = await signedSetup(t);
  await k.sign();
  await k.pay();
  const { doc } = await k.service.doc(k.documentId);
  const page = await businessPage(k);
  await k.service.proposeChange(k.documentId, { ...doc, signers: [kitSigner] }, "New signer");
  assert.equal((await k.pay({ confirmed: false })).structuredContent.code, "pending");
  assert.match(await page.read(), /Payment reminders are paused/);
  const { n } = await k.service.freeze(k.documentId, 2);
  const { challengeId } = await k.service.requestCode(k.documentId, n);
  const code = /\b\d{6}\b/.exec(k.mailer.sent.at(-1)!.text)![0]!;
  await k.service.sign(k.documentId, { challengeId, code, typedName: "Kit Wells", mark: [[[10, 10], [200, 120]]], agree: true });
  assert.equal((await page.post("payment-reminders", "on=1&rev=1")).status, 409);
  assert.match(await page.read(), /Emails kit@example.test/);
  assert.equal((await k.pay({ revision: 1 })).structuredContent.code, "changed");
  const preview = (await k.pay({ confirmed: false })).structuredContent;
  assert.equal(preview.paymentReminders.on, false);
  assert.equal(preview.revision, 2);
  assert.deepEqual(preview.recipients, [kitSigner.email]);
  await k.days(11, 11);
  assert.deepEqual(k.mails().map(m => m.to), []);
  assert.equal((await k.pay({ revision: preview.revision })).structuredContent.paymentReminders.on, true);
  await k.days(12, 12);
  assert.deepEqual(k.mails().map(m => m.to), [kitSigner.email]);
});

for (const surface of ["chat", "page"] as const) {
  test(`a ${surface} reminder approved for the first signer cannot follow the turn to the second`, async t => {
    const k = await setup(t, undefined, [], [{ ...samSigner, order: 1 }, { ...kitSigner, order: 2 }]);
    k.to(day(12));
    const page = await businessPage(k);
    const original = await page.read();
    const listed = await k.call("list_documents");
    const { n } = await k.service.freeze(k.documentId, 1);
    const { challengeId } = await k.service.requestCode(k.documentId, n, samSigner.id);
    const code = /\b\d{6}\b/.exec(k.mailer.sent.at(-1)!.text)![0]!;
    await k.service.sign(k.documentId, { challengeId, code, typedName: samSigner.name, mark: [[[10, 10], [200, 120]]], agree: true });
    // Leave the original view open until the new invitation's cooldown expires.
    k.to(day(14));
    const remind = (signerIds?: string[]) => k.call("send_reminder", { documentId: k.documentId, revision: 1, confirmed: true, signerIds });
    if (surface === "chat") {
      const result = await remind([samSigner.id]);
      assert.deepEqual(k.reminders().map(mail => mail.to), []);
      assert.equal(result.structuredContent.code, "changed");
      assert.equal((await remind()).isError, true);
      assert.equal((await remind([kitSigner.id, kitSigner.id])).isError, true);
      assert.equal((await remind([kitSigner.id])).structuredContent.reminded, true);
      assert.deepEqual(listed._meta["yesdoc/card"].rows[0].remind.signerIds, [samSigner.id]);
    } else {
      const result = await page.post("send", "rev=1&signer=sam");
      assert.deepEqual(k.reminders().map(mail => mail.to), []);
      assert.equal(result.status, 409);
      assert.match(original, /name="signer" value="sam"/);
      assert.match(await page.read(), /name="signer" value="kit"/);
      assert.equal((await page.post("send", "rev=1&signer=kit")).status, 303);
    }
    assert.deepEqual(k.reminders().map(mail => mail.to), [kitSigner.email]);
  });
}

test("reminders follow the agreed order and repeating the same instruction does not refill the plan", async t => {
  const k = await setup(t, undefined, [], [{ ...samSigner, order: 1 }, { ...kitSigner, order: 2 }]);
  const result = await k.set(2);
  assert.deepEqual(result.structuredContent.who, [samSigner.name, kitSigner.name]);
  k.to(day(13));
  await k.run();
  const plan = await k.docs.reminders(k.documentId);
  assert.equal(plan?.left, 4);
  await k.set(2);
  assert.deepEqual(await k.docs.reminders(k.documentId), plan);
  const { n } = await k.service.freeze(k.documentId, 1);
  const { challengeId } = await k.service.requestCode(k.documentId, n, samSigner.id);
  const code = /\b\d{6}\b/.exec(k.mailer.sent.at(-1)!.text)![0]!;
  await k.service.sign(k.documentId, { challengeId, code, typedName: samSigner.name, mark: [[[10, 10], [200, 120]]], agree: true });
  k.to(day(15));
  await k.run();
  assert.deepEqual(k.reminders().map(m => m.to), [samSigner.email, kitSigner.email]);
});

test("reminders do not send from an old schedule without a known audience", async t => {
  const k = await setup(t);
  await k.docs.setReminders(k.documentId, { dueAt: day(11), every: 3, after: 0, left: 5 });
  k.to(day(13));
  await k.run();
  assert.equal(await k.docs.reminders(k.documentId), undefined);
  assert.equal(k.reminders().length, 0);
  const p = await signedSetup(t);
  await p.sign();
  await p.docs.payReminders.set(p.documentId, { dueAt: day(11), sent: {} });
  assert.deepEqual(await p.days(11, 14), []);
  assert.equal(await p.docs.payReminders.get(p.documentId), undefined);
});

test("after claiming a payment email, recheck both permission and the amount before dispatch", async t => {
  for (const change of ["off", "paid", "replacement"]) {
    const k = await signedSetup(t);
    await k.sign();
    await k.pay();
    const settle = k.docs.payReminders.settle.bind(k.docs.payReminders);
    k.docs.payReminders.settle = async (...args) => {
      const saved = await settle(...args);
      if (saved) {
        k.docs.payReminders.settle = settle;
        if (change === "off") await k.pay({ on: false });
        if (change === "paid") await k.service.payStep(k.documentId, "deposit", { method: "e-transfer", paidOn: "2026-12-11" });
        if (change === "replacement") {
          const { doc } = await k.service.doc(k.documentId);
          await k.service.proposeChange(k.documentId, { ...doc, signers: [kitSigner] }, "New signer");
        }
      }
      return saved;
    };
    assert.deepEqual(await k.days(11, 12), [], change);
    if (change === "off") assert.equal(await k.docs.payReminders.get(k.documentId), undefined);
  }
});

test("a partial provider failure cannot give the other recipient a sixth email", async t => {
  const k = await setup(t, undefined, [], [samSigner, kitSigner]);
  const send = k.mailer.send.bind(k.mailer);
  k.mailer.send = async mail => {
    if (mail.to === kitSigner.email) throw new Error("provider timeout");
    await send(mail);
  };
  await k.set(2);
  for (let n = 12; n < 30; n++) { k.to(day(n)); await k.run(); }
  assert.deepEqual(k.reminders().map(m => m.to), Array(5).fill(samSigner.email));
  assert.equal(await k.docs.reminders(k.documentId), undefined);
});

const studio = { name: "Half Light", email: "studio@example.test" };
const heard = (k: Awaited<ReturnType<typeof setup>>) => k.mailer.sent.filter((one) => one.to === studio.email).map((one) => one.subject);

test("the sender hears once that it is still unsigned, and once if it expires", async (t) => {
  const k = await setup(t, undefined, [], [samSigner, kitSigner], { from: studio, expiresAt: "2026-12-20T23:00:00Z" });
  for (let n = 11; n <= 12; n++) { k.to(day(n)); await k.run(); }
  assert.deepEqual(heard(k), [], "three days pass first");
  k.to(day(13));
  await Promise.all([k.run(), k.run(), k.run()]);
  assert.deepEqual(heard(k), ["Not signed yet: Deck repair"]);
  const mail = k.mailer.sent.at(-1)!;
  assert.match(mail.text, /still waiting for a signature/);
  assert.match(mail.text, /Sam Okafor and Kit Wells/);
  assert.match(mail.text, new RegExp(`/business/d/${k.documentId}`));
  for (let n = 14; n <= 20; n++) { k.to(day(n)); await k.run(); }
  assert.equal(heard(k).length, 1, "one follow-up, not a series");
  k.to(day(21));
  await Promise.all([k.run(), k.run()]);
  assert.deepEqual(heard(k).slice(1), ["Deck repair expired before it was signed"]);
  assert.match(k.mailer.sent.at(-1)!.text, /expired Dec 20, 2026 without every signature\.\s+To open it for signing again, revise it with a later date\./);
  for (let n = 22; n <= 28; n++) { k.to(day(n)); await k.run(); }
  assert.equal(heard(k).length, 2);
  assert.equal(await k.docs.unsigned.get(k.documentId), undefined);
});

test("the follow-up waits for reminders to finish, and starts again with a revision", async (t) => {
  const k = await setup(t, undefined, [], [samSigner], { from: studio });
  await k.set(2);
  const days: number[] = [];
  for (let n = 11; n <= 31; n++) {
    k.to(day(n));
    const before = heard(k).length;
    await k.run();
    if (heard(k).length > before) days.push(n);
  }
  assert.equal(k.reminders().length, 5);
  assert.deepEqual(days, [23], "the last reminder went on the 20th");

  const { id: _id, ...doc } = (await k.service.doc(k.documentId)).doc;
  const rev = await k.call("propose_revision", { documentId: k.documentId, document: { ...doc, title: "Deck and stairs" }, note: "Stairs too." });
  await k.call("send_document", { proposalId: rev.structuredContent.proposalId, to: [samSigner.email], totalCents: rev.structuredContent.totalCents });
  k.to("2027-01-02T15:20:00Z"); await k.run();
  assert.equal(heard(k).length, 1);
  k.to("2027-01-03T15:20:00Z"); await k.run();
  assert.equal(heard(k).at(-1), "Not signed yet: Deck and stairs");
});

test("a signed or withdrawn agreement, or one sent only to yourself, is never followed up", async (t) => {
  const gone = await setup(t, undefined, [], [samSigner], { from: studio });
  await gone.service.withdraw(gone.documentId);
  const self = await setup(t, undefined, [], [{ id: "me", name: "Half Light", email: studio.email }], { from: studio });
  const before = heard(self).length;
  for (const k of [gone, self]) for (const n of [13, 14, 20]) { k.to(day(n)); await k.run(); }
  assert.deepEqual(heard(gone), []);
  assert.equal(heard(self).length, before);
});

test("the sender hears when an email comes back, and can try again", async (t) => {
  const k = await setup(t, undefined, [], [samSigner, kitSigner], { from: studio });
  const invite = k.mailer.sent.find((one) => one.to === samSigner.email)!;
  const post = (event: object, { secret = HOOK, at = Date.now(), id = "msg_1" } = {}) => {
    const body = JSON.stringify(event), sent = String(Math.floor(at / 1000));
    const signature = createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`${id}.${sent}.${body}`).digest("base64");
    return fetch(k.publicUrl + "/api/resend/webhook", { method: "POST", body, headers: { "content-type": "application/json", "svix-id": id, "svix-timestamp": sent, "svix-signature": `v1,AAAA v1,${signature}` } });
  };
  const bounced = (tags: object | undefined, type = "email.bounced") => ({ type, data: { to: [samSigner.email], bounce: { type: "Permanent" }, ...(tags ? { tags } : {}) } });

  // Only Resend can say so, only lately, and only about a signing email.
  assert.equal((await post(bounced(invite.tags), { secret: "whsec_" + Buffer.from("another").toString("base64") })).status, 400);
  assert.equal((await post(bounced(invite.tags), { at: Date.now() - 600_000 })).status, 400);
  assert.equal((await fetch(k.publicUrl + "/api/resend/webhook", { method: "POST", body: "{}" })).status, 400);
  for (const event of [bounced(invite.tags, "email.delivered"), bounced(undefined), bounced({ ...invite.tags, rev: "9" }), bounced({ ...invite.tags, doc: "A".repeat(22) })])
    assert.equal((await post(event)).status, 200);
  assert.deepEqual(heard(k), []);

  assert.equal((await post(bounced({ ...invite.tags, round: "1oops" }))).status, 200);
  assert.deepEqual(heard(k), []);
  const reports = await Promise.all([post(bounced(invite.tags)), post(bounced(invite.tags), { id: "msg_2" })]);
  assert.deepEqual(reports.map(r => r.status), [200, 200]);
  assert.deepEqual(heard(k), ["Email to Sam Okafor came back — Deck repair"]);
  assert.match(k.mailer.sent.at(-1)!.idempotencyKey!, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(k.mailer.sent.at(-1)!.text, /haven’t seen/);
  assert.match(k.mailer.sent.at(-1)!.text, /sam@example\.test came back/);
  assert.deepEqual((await k.docs.delivery(k.documentId))!.failed, ["sam"]);

  const cookie = (await fetch(k.publicUrl + "/business/signin", { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "key=a-local-business-key" })).headers.get("set-cookie")!.split(";")[0]!;
  const page = await (await fetch(`${k.publicUrl}/business/d/${k.documentId}`, { headers: { cookie } })).text();
  assert.match(page, /The email to Sam Okafor came back\. Check the address/);
  const sent = k.mailer.sent.length;
  await fetch(`${k.publicUrl}/business/d/${k.documentId}/send`, { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: "signer=sam&retry=1" });
  const [again, ...rest] = k.mailer.sent.slice(sent);
  assert.equal(again!.to, samSigner.email);
  assert.equal(rest.length, 0);
  assert.notEqual(again!.idempotencyKey, invite.idempotencyKey, "Resend would answer a repeated key without sending");
  assert.deepEqual((await k.docs.delivery(k.documentId))!.failed, []);

  assert.equal(again!.tags?.round, "1");
  assert.equal((await post(bounced(invite.tags), { id: "msg_3" })).status, 200);
  assert.deepEqual((await k.docs.delivery(k.documentId))!.failed, [], "a delayed duplicate cannot reopen a successful retry");
  assert.equal(heard(k).length, 1);

  // If the sender notice fails, return a retryable response. A second callback
  // for the same email can finish the notice without counting another bounce.
  k.breakMail(true);
  const notice = bounced(again!.tags, "email.suppressed");
  assert.equal((await post(notice)).status, 503);
  assert.deepEqual((await k.docs.delivery(k.documentId))!.failed, ["sam"]);
  k.breakMail(false);
  assert.equal((await post(notice)).status, 200);
  assert.equal((await post(notice)).status, 200);
  assert.equal(heard(k).length, 2);
  assert.equal((await k.docs.delivery(k.documentId))!.bounces, 2);
  const other = k.mailer.sent.find(one => one.to === kitSigner.email)!;
  await k.service.withdraw(k.documentId);
  assert.equal((await post(bounced(other.tags, "email.failed"))).status, 200);
  assert.equal(heard(k).length, 2);
});

test("a revision proposed in chat gives its total, and warns that signatures already given are lost", async (t) => {
  const k = await setup(t, undefined, [], [samSigner, kitSigner], { from: studio });
  const { id: _id, ...doc } = (await k.service.doc(k.documentId)).doc;
  const propose = (title: string) => k.call("propose_revision", { documentId: k.documentId, document: { ...doc, title }, note: "Stairs too." });
  assert.doesNotMatch((await propose("Deck and stairs")).content[0].text, /already signed/);
  await k.service.freeze(k.documentId, 1);
  const { challengeId } = await k.service.requestCode(k.documentId, 1, "sam");
  const code = /^\s{4}(\d{6})$/m.exec(k.mailer.sent.at(-1)!.text)![1]!;
  await k.service.sign(k.documentId, { challengeId, code, typedName: samSigner.name, mark: [[[10, 10], [200, 120], [400, 40]]], agree: true });
  const { content, structuredContent } = await propose("Deck, stairs and rail");
  assert.match(content[0].text, /Sam Okafor already signed\. Once this is sent, everyone signs again\./);
  assert.match(structuredContent.preview.status, /everyone signs again/);
  assert.deepEqual([structuredContent.totalCents, structuredContent.currency], [420000, "CAD"]);
});

/** An agreement with a term, signed on Dec 10, 2026 and starting Jan 1, 2027. */
async function withTerm(t: TestContext, term: object) {
  const k = await setup(t, undefined, [{ kind: "term", id: "term", starts: { date: "2027-01-01" }, ...term }], [samSigner], { from: studio, timeZone: "America/Edmonton" });
  const { n } = await k.service.freeze(k.documentId, 1);
  const { challengeId } = await k.service.requestCode(k.documentId, n);
  const code = /\b\d{6}\b/.exec(k.mailer.sent.at(-1)!.text)![0];
  await k.service.sign(k.documentId, { challengeId, code, typedName: samSigner.name, mark: [[[10, 10], [200, 120]]], agree: true });
  const from = heard(k).length;
  /** Runs every day of a stretch, and says which day each email went. */
  const through = async (first: string, last: string) => {
    const went: [string, string][] = [];
    for (let at = Date.parse(first + "T15:20:00Z"); at <= Date.parse(last + "T15:20:00Z"); at += 86_400_000) {
      k.to(new Date(at).toISOString());
      const before = heard(k).length;
      await Promise.all([k.run(), k.run()]);
      went.push(...heard(k).slice(before).map((subject): [string, string] => [new Date(at).toISOString().slice(0, 10), subject]));
    }
    return went;
  };
  return { ...k, through, from };
}

test("the sender hears two weeks before the last day to give notice, and not every month after", async (t) => {
  const k = await withTerm(t, { months: 6, renews: true, renewMonths: 1, noticeDays: 30 });
  assert.deepEqual(await k.through("2026-12-11", "2027-09-30"), [["2027-05-17", "Last day to give notice is May 31, 2027: Deck repair"]]);
  const mail = k.mailer.sent.findLast((one) => one.to === studio.email)!;
  assert.match(mail.text, /with Sam Okafor carries on month to month after Jun 30, 2027, unless one of you gives notice by May 31, 2027\./);
  assert.match(mail.text, new RegExp(`/business/d/${k.documentId}#due`));
  assert.equal(await k.docs.termDates.get(k.documentId), undefined);
});

test("a yearly renewal is said each year, and an end once", async (t) => {
  const yearly = await withTerm(t, { months: 12, renews: true });
  assert.deepEqual(await yearly.through("2027-12-01", "2028-12-31"), [["2027-12-17", "Deck repair renews after Dec 31, 2027"], ["2028-12-17", "Deck repair renews after Dec 31, 2028"]]);
  const ends = await withTerm(t, { months: 3, renews: false });
  assert.deepEqual(await ends.through("2027-03-01", "2027-04-30"), [["2027-03-17", "Deck repair ends after Mar 31, 2027"]]);
  assert.match(ends.mailer.sent.findLast((one) => one.to === studio.email)!.text, /ask them to renew it from the agreement/);
});

test("notice given moves the email to the day it ends, and mail trouble never sends it twice", async (t) => {
  const k = await withTerm(t, { months: 6, renews: true, noticeDays: 30 });
  k.to("2027-02-01T15:20:00Z");
  const state = await k.service.state(k.documentId);
  const term = (await k.service.signedTerms(state))!.due!.term!;
  const { token } = termReviews(k.documentId, state.signed!.n, term, "signer").find((one) => one.action === "notice")!;
  await k.service.confirmTerm(k.documentId, "signer", token, state.head.hash);
  assert.deepEqual(await k.through("2027-02-02", "2027-07-31"), [["2027-06-16", "Deck repair ends after Jun 30, 2027"]]);
  assert.doesNotMatch(k.mailer.sent.findLast((one) => one.to === studio.email)!.text, /To carry on/);

  const short = await withTerm(t, { months: 1, renews: false });
  assert.deepEqual(await short.through("2026-12-11", "2027-02-10"), [], "a one-month job needs no countdown");
});
