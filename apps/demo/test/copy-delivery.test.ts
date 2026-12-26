import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileSealKey, memoryMailer, SigningService, SqliteStore } from "@yesdoc/core";
import { createApp } from "../src/app.ts";
import { sqliteDocIndex } from "../src/docs.ts";
import { sampleForSelf } from "../src/home-examples.ts";

async function setup(t: TestContext, withMail = true) {
  const home = mkdtempSync(join(tmpdir(), "yesdoc-copies-"));
  const store = new SqliteStore(":memory:");
  const docs = sqliteDocIndex(store.db);
  const server = createServer();
  t.after(() => {
    server.close();
    store.close();
    rmSync(home, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const publicUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const clock = { ms: Date.parse("2026-12-11T18:00:00Z") };
  const now = () => new Date(clock.ms);
  const mailer = memoryMailer();
  const send = mailer.send;
  let fail = true;
  mailer.send = async mail => {
    if (fail && mail.to === "client@example.test") {
      fail = false;
      throw Error("Private mail vendor response");
    }
    await send(mail);
  };
  let code = "";
  const service = new SigningService({
    store, now, sealKey: fileSealKey({ dir: home }),
    sender: { send: async message => { code = message.code; } },
  });
  const businessKey = "offline-signed-copy-test";
  const logs: string[] = [];
  server.on("request", createApp({
    service, store, docs, businessKey, publicUrl, now, demo: false, log: message => logs.push(message),
    links: withMail ? { from: "host@example.test", mailer } : undefined,
  }));
  const input = sampleForSelf("fence", "2026-12-11")!;
  input.cc = [{ name: "Bookkeeper", email: "books@example.test" }];
  const { docId } = await service.create(input);
  await docs.add(docId, now().toISOString());
  const sign = async (rev: number) => {
    const { n } = await service.freeze(docId, rev, { group: { Scope: "plus" }, ack: { "ack-terms": true } });
    const { challengeId } = await service.requestCode(docId, n);
    await service.sign(docId, { challengeId, code, agree: true, typedName: "Erin McLeod", mark: [[[8, 8], [120, 60], [200, 15]]] });
    return n;
  };
  const path = "/business/d/" + docId;
  const post = (url: string, fields: Record<string, string>, cookie = "") => fetch(publicUrl + url, {
    method: "POST", redirect: "manual", headers: { cookie }, body: new URLSearchParams(fields),
  });
  const cookie = (await post("/business/signin", { key: businessKey })).headers.getSetCookie()[0]!.split(";")[0]!;
  const get = async (url: string, session = "") => (await fetch(publicUrl + url, { headers: { cookie: session } })).text();
  const sender = (query = "") => get(path + query, cookie);
  const action = (fields: Record<string, string>) => post(path + "/copy", fields, cookie);
  return { service, store, docs, mailer, input, docId, sign, path, cookie, get, post, sender, action, clock, logs };
}

test("only the sender sees per-recipient results for a completed version", async t => {
  const { sign, sender, docId, get, logs, store, mailer } = await setup(t);
  assert.doesNotMatch(await sender(), /Signed copies/);
  await sign(1);
  assert.deepEqual(mailer.sent.map(m => m.to), ["office@example.test", "books@example.test"]);
  const cc = mailer.sent[1]!;
  assert.match(cc.text, /for your records/i);
  assert.match(cc.html!, /No signature or payment is requested/);
  assert.doesNotMatch(cc.text + cc.html, /You agreed to|What happens next|Next: Deposit|Next · Deposit|Schedule:/i);
  assert.ok(cc.text.includes("/d/" + docId) && cc.attachments?.length === 1);
  const page = await sender();
  assert.match(page, /Signed copies/);
  assert.match(page, /Erin McLeod[\s\S]*Email unconfirmed/);
  assert.match(page, /Bookkeeper[\s\S]*Mail service accepted/);
  assert.doesNotMatch(page + logs.join(), /Private mail vendor response/);
  for (const suffix of ["", "/record", "/record.json", "/doc.json"]) {
    assert.doesNotMatch(await get("/d/" + docId + suffix), /Signed copies|Mail service accepted|Email unconfirmed|books@example.test|Bookkeeper/);
  }
  const lines = await store.readLog("host:copies:" + docId);
  assert.equal(lines.length, 3);
  assert.doesNotMatch(JSON.stringify(lines), /@|Erin|Bookkeeper|vendor response/);
});

test("a retry sends only the requested signer's original signed version, once across simultaneous requests", async t => {
  const { service, input, docId, docs, mailer, sender, path, action, sign, post, cookie, clock } = await setup(t);
  const fields = { n: "1", slot: "s0", action: "resend" };
  const other = await service.create(input);
  await docs.add(other.docId, "2026-12-11T18:00:00Z", "other-business");
  assert.equal((await post(path + "/copy", fields)).status, 403);
  assert.equal((await post("/business/d/" + other.docId + "/copy", fields, cookie)).status, 404);
  assert.equal((await action(fields)).status, 400);
  await sign(1);
  const original = await service.sealedPdf(docId);
  assert.match(await sender(), /Resend PDF/);
  const invalidFields: Record<string, string>[] = [{ n: "2" }, { slot: "from" }, { slot: "c0" }, { slot: "s1" }, { to: "other@example.test" }];
  for (const invalid of invalidFields) {
    assert.equal((await action({ ...fields, ...invalid })).status, 400);
  }
  const before = mailer.sent.length;
  const log = await service.audit(docId);
  const attempts = await Promise.all([action(fields), action(fields)]);
  assert.deepEqual(attempts.map(r => r.status).sort(), [303, 429]);
  assert.equal(mailer.sent.length, before + 1);
  const copy = mailer.sent.at(-1)!;
  assert.equal(copy.to, "client@example.test");
  assert.deepEqual(copy.attachments?.[0]?.content, original);
  assert.match(copy.subject, /version 1/i);
  assert.match(await sender(), /Resend accepted/);
  assert.deepEqual(await service.audit(docId), log);
  clock.ms += 61_000;
  const { rev } = await service.proposeChange(docId, { ...input, title: "Updated fence agreement" }, "Updated the title");
  await sign(rev);
  assert.doesNotMatch(await sender(), /Resend accepted/);
  assert.match(await sender("?copyVersion=1"), /Resend accepted/);
  assert.equal((await action(fields)).status, 303);
  const prior = mailer.sent.at(-1)!;
  assert.deepEqual(prior.attachments?.[0]?.content, original);
  assert.doesNotMatch(prior.subject + prior.text, /Updated fence agreement|\/d\//);
  clock.ms += 61_000;
  assert.equal((await action(fields)).status, 303);
  clock.ms += 61_000;
  assert.equal((await action(fields)).status, 429);
});

test("a handoff requires the sender's confirmation and remains a private account statement", async t => {
  const { sign, sender, action, service, store, get, docId, mailer } = await setup(t);
  await sign(1);
  const before = await service.audit(docId);
  const count = mailer.sent.length;
  const fields = { n: "1", slot: "s0", action: "handoff" };
  assert.equal((await action(fields)).status, 400);
  assert.equal((await action({ ...fields, confirm: "1", slot: "c0" })).status, 400);
  assert.match(await sender(), /I gave Erin McLeod a paper copy of version 1/);
  for (let i = 0; i < 2; i++) assert.equal((await action({ ...fields, confirm: "1" })).status, 303);
  const page = await sender();
  assert.match(page, /Paper handoff recorded by your business/);
  assert.match(page, /does not prove receipt/);
  assert.doesNotMatch(page, /I gave Erin McLeod/);
  assert.equal(mailer.sent.length, count);
  assert.equal((await store.readLog("host:copies:" + docId)).filter(e => e.kind === "handoff").length, 1);
  assert.deepEqual(await service.audit(docId), before);
  for (const suffix of ["", "/record", "/record.json", "/doc.json"]) {
    assert.doesNotMatch(await get("/d/" + docId + suffix), /handoff|copies:|books@example.test/);
  }
});

test("a missing history says nothing about past delivery and allows a manual record without mail", async t => {
  const { sign, sender, action, mailer } = await setup(t, false);
  await sign(1);
  const page = await sender();
  assert.match(page, /Older copies may have been sent before tracking began/);
  assert.doesNotMatch(page, /Email unconfirmed|Resend PDF|Mail service accepted/);
  const fields = { slot: "s0", n: "1" };
  assert.equal((await action({ ...fields, action: "resend" })).status, 400);
  assert.equal((await action({ ...fields, action: "handoff", confirm: "1" })).status, 303);
  assert.match(await sender(), /Paper handoff recorded by your business/);
  assert.equal(mailer.sent.length, 0);
});

test("a provider error stays unconfirmed and a damaged copy never leaves the store", async t => {
  const { sign, service, docId, store, sender, action, mailer, clock, logs } = await setup(t);
  await sign(1);
  const fields = { slot: "s0", n: "1", action: "resend" };
  let attempts = 0;
  mailer.send = async () => {
    attempts++;
    throw Error("Private vendor failure");
  };
  assert.equal((await action(fields)).status, 303);
  const page = await sender();
  assert.match(page, /Resend unconfirmed/);
  assert.match(page, /Check with the recipient before resending/);
  assert.doesNotMatch(page + logs.join(), /Private vendor failure/);
  assert.equal((await action(fields)).status, 429);
  clock.ms += 61_000;
  const signed = (await service.state(docId)).signed!;
  store.db.prepare("UPDATE blobs SET bytes=x'00' WHERE sha256=?").run(signed.sealed);
  assert.equal((await action(fields)).status, 409);
  assert.equal(attempts, 1);
});

test("a private history write failure preserves signing and prevents an untracked resend", async t => {
  const { store, sign, docId, service, sender, action, mailer, logs } = await setup(t);
  // Only the extra register is unavailable. The agreement and seals still work.
  store.db.exec(`CREATE TRIGGER private_history_outage BEFORE INSERT ON log
    WHEN NEW.doc_id LIKE 'host:copies:%' BEGIN SELECT RAISE(ABORT, 'private database detail'); END`);
  await sign(1);
  const pdf = await service.sealedPdf(docId);
  assert.equal((await service.check(pdf)).seal, "intact");
  assert.deepEqual(mailer.sent.map(m => m.to), ["office@example.test", "books@example.test"]);
  assert.match(await sender(), /No delivery record/);
  const response = await action({ slot: "s0", n: "1", action: "resend" });
  assert.equal(response.status, 503);
  assert.equal(mailer.sent.length, 2);
  assert.ok(logs.includes("yesdoc.delivery.copy_record_failed"));
  assert.doesNotMatch(logs.join() + await response.text(), /private database detail/);
  assert.deepEqual(await service.sealedPdf(docId), pdf);
});
