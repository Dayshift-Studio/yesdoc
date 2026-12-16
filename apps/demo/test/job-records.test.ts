import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import { appendLog, fileSealKey, sha256, SigningService, SqliteStore, type Answers } from "@yesdoc/core";
import { OWNER } from "../src/accounts.ts";
import { createApp } from "../src/app.ts";
import { sqliteDocIndex } from "../src/docs.ts";
import { sampleForSelf } from "../src/home-examples.ts";
import { bookkeepingCsv, jobRecordsZip } from "../src/job-records.ts";

async function fixture(t: TestContext, owner = "owner-a") {
  const home = mkdtempSync(join(tmpdir(), "yesdoc-exports-"));
  const store = new SqliteStore(":memory:");
  t.after(() => {
    store.close();
    rmSync(home, { recursive: true, force: true });
  });
  const docs = sqliteDocIndex(store.db);
  let code = "";
  let when = "2026-12-03T10:00:00Z";
  const service = new SigningService({
    store, sealKey: fileSealKey({ dir: home }), now: () => new Date(when),
    sender: { send: async (m) => { code = m.code; } },
  });
  const input = sampleForSelf("fence", "2026-12-01")!;
  input.cc = [{ email: "copies@example.test" }];
  const { docId } = await service.create(input, "private-sender-message");
  await docs.add(docId, when, owner);
  async function sign(rev = 1, answers: Answers = { group: { Scope: "plus" }, ack: { "ack-terms": true } }) {
    const { n } = await service.freeze(docId, rev, answers);
    const { challengeId } = await service.requestCode(docId, n);
    return service.sign(docId, {
      challengeId, code, typedName: "Erin McLeod", agree: true,
      mark: [[[8, 8], [172, 164], [600, 44]]],
    });
  }
  async function archive() {
    const bytes = await jobRecordsZip({ store, docs, docId, owner });
    const file = join(home, "job.zip");
    writeFileSync(file, bytes);
    execFileSync("unzip", ["-t", file]);
    const get = (name: string) => execFileSync("unzip", ["-p", file, name]);
    return { get, bytes, manifest: JSON.parse(get("manifest.json").toString()) };
  }
  return { store, docs, docId, owner, input, service, sign, archive, at: (iso: string) => { when = iso; } };
}

test("a sender can keep the exact signed PDF and reviewed pages without exporting secret links or private messages", async (t) => {
  const job = await fixture(t, OWNER);
  const { sealed } = await job.sign();
  const { get, bytes, manifest } = await job.archive();
  assert.equal(sha256(get("agreements/version-1.pdf")), sealed);
  assert.equal(sha256(get("source/version-1-reviewed.pdf")), sha256(await job.service.versionPdf(job.docId, 1)));
  assert.equal(manifest.versions[0].totalCents, 460000);
  assert.equal(manifest.versions[0].signedSha256, sealed);
  assert.match(manifest.jobId, /^job-[0-9a-f]{24}$/);
  for (const secret of [job.docId, job.owner + "@", "copies@example.test", "private-sender-message"]) {
    assert.equal(bytes.includes(secret), false);
  }
});

test("a re-signed job preserves an undone legacy signature outside the completed agreements", async t => {
  const job = await fixture(t);
  const original = await job.sign();
  const undone = await appendLog(job.store, job.docId, {
    kind: "agent.undone", data: { n: 1 }, at: new Date("2026-12-03T11:00:00Z"),
  });
  await assert.rejects(jobRecordsZip(job), { status: 409 });
  job.at("2026-12-04T14:00:00Z");
  const current = await job.sign();
  const { get, bytes, manifest } = await job.archive();
  assert.equal(manifest.currentVersion, 2);
  assert.equal(manifest.versions[0].undoneAt, undone.at);
  assert.equal(bytes.includes("agreements/version-1.pdf"), false);
  assert.equal(sha256(get("undone/version-1.pdf")), original.sealed);
  assert.equal(sha256(get("agreements/version-2.pdf")), current.sealed);
});

// All cells, including amounts and headings, use RFC 4180 quoting.
function rows(csv: string) {
  const cells = csv.trimEnd().split("\r\n").map(line =>
    [...line.matchAll(/"((?:[^"]|"")*)"/g)].map(match => match[1]!.replaceAll('""', '"')));
  const header = cells.shift()!;
  return cells.map(row => {
    assert.equal(row.length, header.length);
    return Object.fromEntries(header.map((key, i) => [key, row[i]!]));
  });
}

test("monthly activity keeps invoices separate from cash, reverses voids and refunds, and dates backfilled payments correctly", async (t) => {
  const job = await fixture(t);
  await job.sign();
  job.at("2027-01-01T04:00:00Z"); // Dec 31 in Edmonton.
  const first = await job.service.invoice(job.docId, { amountCents: 25000 });
  await job.service.recordPayment(job.docId, first.i, { amountCents: 1201 });
  const second = await job.service.invoice(job.docId, { amountCents: 2222 });
  job.at("2027-01-02T10:00:00Z");
  await job.service.voidInvoice(job.docId, second.i, "private-void-message");
  await job.service.payStep(job.docId, "deposit", { amountCents: 3020, method: "e-transfer", paidOn: "2026-12-30" });
  await job.service.refundStep(job.docId, "deposit", { amountCents: 500, method: "cash" });
  const december = await bookkeepingCsv({ ...job, month: "2026-12" });
  const january = await bookkeepingCsv({ ...job, month: "2027-01" });
  assert.deepEqual(rows(december).map(r => [r.Date, r.Event, r.Invoice, r.Invoiced, r.Received, r.Method]), [
    ["2026-12-30", "step.paid", "", "", "30.20", "e-transfer"],
    ["2026-12-31", "invoice.sent", "1", "250.00", "", ""],
    ["2026-12-31", "payment.received", "1", "", "12.01", ""],
    ["2026-12-31", "invoice.sent", "2", "22.22", "", ""],
  ]);
  assert.deepEqual(rows(january).map(r => [r.Event, r.Invoice, r.Invoiced, r.Received]), [
    ["invoice.voided", "2", "-22.22", ""], ["step.refunded", "", "", "-5.00"],
  ]);
  assert.equal(rows(await bookkeepingCsv({ ...job, month: "2026-12", timeZone: "UTC" })).length, 1);
  assert.equal(rows(await bookkeepingCsv({ ...job, owner: OWNER, month: "2026-12" })).length, 0);
  assert.equal(rows(december)[1]!["PDF SHA-256"], first.sealed);
  assert.equal(new Set(rows(december).map(r => r["Event ID"])).size, 4);
  assert.doesNotMatch(december + january, /private-|example.test/);
  assert.equal(december.includes(job.docId), false);
});

async function openJob(t: TestContext, job: Awaited<ReturnType<typeof fixture>>) {
  const server = createServer();
  t.after(() => { server.close(); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const publicUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const businessKey = "job-download-test-key";
  server.on("request", createApp({ ...job, publicUrl, businessKey, demo: false }));
  const login = await fetch(publicUrl + "/business/signin", {
    method: "POST", redirect: "manual", body: new URLSearchParams({ key: businessKey }),
  });
  const cookie = login.headers.getSetCookie()[0]!.split(";")[0]!;
  return async (path: string) => {
    const headers = path.startsWith("/business/") ? { cookie } : undefined;
    const response = await fetch(publicUrl + path, { headers, redirect: "manual" });
    assert.equal(response.status, 200);
    return response;
  };
}

test("a legacy impossible payment day uses the entry date with a warning in both sender downloads", async t => {
  const job = await fixture(t, OWNER);
  await job.sign();
  // Replay an older entry accepted by Date.parse, including a missing receipt.
  await appendLog(job.store, job.docId, {
    kind: "step.paid", at: new Date("2027-01-01T03:00:00Z"),
    data: { step: "deposit", p: 1, amountCents: 5000, method: "cash", paidOn: "2026-11-31" },
  });
  job.at("2027-01-02T14:00:00Z");
  await job.service.invoice(job.docId, { amountCents: 1000 });
  const download = await openJob(t, job);
  const month = async (value: string) => rows(await (await download("/business/bookkeeping/activity.csv?month=" + value)).text());
  const december = await month("2026-12");
  assert.equal(december.length, 1);
  assert.equal(december[0]!.Date, "2026-12-31");
  assert.equal(december[0]!.Received, "50.00");
  assert.match(december[0]!.Warning!, /invalid payment date.*recorded date/i);
  assert.deepEqual((await month("2027-01")).map(r => [r.Event, r.Warning]), [["invoice.sent", ""]]);
  const zip = await download(`/business/d/${job.docId}/records.zip`);
  assert.ok(Buffer.from(await zip.arrayBuffer()).includes(december[0]!.Warning!));
});

async function reducedFence(t: TestContext, paidCents: number) {
  const job = await fixture(t, OWNER);
  const { docId, service, input } = job;
  input.parts = input.parts.filter(p => p.kind !== "schedule");
  await service.revise(docId, input, "Invoice separately");
  await job.sign(2);
  const invoice = await service.invoice(docId, { owner: OWNER, amountCents: 460000 });
  await service.recordPayment(docId, invoice.i, { amountCents: paidCents });
  await service.proposeChange(docId, { ...input, title: "Pine fence" }, "Switch to pine");
  const get = await openJob(t, job);
  assert.doesNotMatch(await (await get("/business/d/" + docId)).text(), /owed back/);
  await job.sign(3, { group: { Scope: "base" }, ack: { "ack-terms": true } });
  const pages = async () => ({
    business: await (await get("/business/d/" + docId)).text(),
    signer: await (await get("/d/" + docId)).text(),
  });
  return { pages, service, docId, invoice };
}

test("a signed price cut on a paid standalone invoice shows both parties what is owed back", async t => {
  const { pages, service, docId, invoice } = await reducedFence(t, 460000);
  const { business, signer } = await pages();
  for (const page of [business, signer]) {
    assert.match(page, /\$1,400\.00 is owed back to the client/);
    assert.doesNotMatch(page, /Nothing is owing|Refund recorded|Record payment/);
  }
  assert.match(business, /arrange the return with the client/i);
  assert.match(signer, /contact the business/i);
  assert.equal(sha256(await service.statementPdf(docId, "invoice", invoice.i)), invoice.sealed);
});

test("both parties see only the reduced balance due on a partly paid invoice after signing a price cut", async t => {
  const { pages, service, docId, invoice } = await reducedFence(t, 150000);
  const { business, signer } = await pages();
  for (const page of [business, signer]) {
    assert.match(page, /\$1,700\.00 remains payable across the agreement/);
    assert.doesNotMatch(page, /\$3,100\.00 still owing|owed back/);
  }
  assert.match(business, /name="amount"[^>]*value="1700\.00"/);
  assert.doesNotMatch(signer, /Record payment/);
  await service.recordPayment(docId, invoice.i, { amountCents: 170000 });
  for (const page of Object.values(await pages())) {
    assert.match(page, /No further payment is due/);
    assert.doesNotMatch(page, /still owing|owed back|Record payment/);
  }
});

test("refunds use the original funds across months and flag uncertain legacy splits without disguising them as cash", async t => {
  const job = await fixture(t);
  await job.sign();
  await job.service.payStep(job.docId, "deposit", { method: "trust", amountCents: 12000, heldBy: "Test trust account" });
  job.at("2027-01-02T15:00:00Z");
  const legacy = async (p: number, amountCents: number) => appendLog(job.store, job.docId, {
    kind: "step.refunded", at: new Date("2027-01-02T15:00:00Z"),
    data: { p, step: "deposit", method: "wire", amountCents, paidOn: "2027-01-02", source: "recorded" },
  });
  await legacy(2, 2000);
  await job.service.payStep(job.docId, "deposit", { method: "cash", amountCents: 5500 });
  await job.service.refundStep(job.docId, "deposit", { method: "wire", amountCents: 1500 });
  await job.service.refundStep(job.docId, "deposit", { method: "trust", amountCents: 3000 });
  await legacy(6, 1000);
  const january = rows(await bookkeepingCsv({ ...job, month: "2027-01" }));
  assert.deepEqual(january.map(r => [r.Received, r["Held in trust"], r["Unallocated refund"]]), [
    ["", "-20.00", ""], ["55.00", "", ""], ["-15.00", "", ""], ["", "-30.00", ""], ["", "", "-10.00"],
  ]);
  assert.match(january.at(-1)!.Warning!, /refund source unclear/i);
  assert.equal(january.at(-1)!["Payment tax"], "");
  assert.deepEqual(rows((await job.archive()).get("ledger.csv").toString()).slice(1), january);
});

async function mixedRefund(t: TestContext, amountCents: number) {
  const job = await fixture(t, OWNER);
  await job.sign();
  const { docId, service } = job;
  await service.payStep(docId, "deposit", { method: "trust", amountCents: 10000, heldBy: "Test trust account" });
  await service.payStep(docId, "deposit", { method: "cash", amountCents: 10000 });
  await appendLog(job.store, docId, {
    kind: "step.refunded", at: new Date("2026-12-03T10:00:00Z"),
    data: { p: 3, step: "deposit", method: "wire", amountCents, paidOn: "2026-12-03", source: "recorded" },
  });
  return job;
}

test("a legacy wire refund on mixed funds only permits returns backed by a known source", async t => {
  const job = await mixedRefund(t, 10000);
  const { docId, service } = job;
  const activity = () => bookkeepingCsv({ ...job, month: "2026-12" });
  const before = await activity();
  assert.equal(rows(before).at(-1)!["Unallocated refund"], "-100.00");
  const refund = (method: "cash" | "trust", amountCents: number) => service.refundStep(docId, "deposit", { method, amountCents });
  for (const method of ["trust", "cash"] as const) {
    await assert.rejects(refund(method, 1), { code: "over_refund", message: /reconcile/i });
  }
  assert.equal(await activity(), before);

  // New receipts can be returned without guessing how the older money moved.
  await service.payStep(docId, "deposit", { method: "cash", amountCents: 2500 });
  await assert.rejects(refund("cash", 2501), { code: "over_refund" });
  await refund("cash", 2500);
  assert.equal(rows(await activity()).at(-1)!.Received, "-25.00");
});

test("only the business sees how to reconcile an unclear refund and can return the confirmed portions", async t => {
  const job = await mixedRefund(t, 4000);
  const { docId, service } = job;
  const get = await openJob(t, job);
  const business = async () => (await get("/business/d/" + docId)).text();
  const page = await business();
  assert.match(page, /\$40\.00 of the remaining credit has an unclear source/);
  assert.match(page, /Reconcile the job ledger with the trust and business statements/);
  assert.match(page, /\$60\.00 in trust and \$60\.00 with the business/);
  assert.match(page, /Record a refund/);
  assert.doesNotMatch(await (await get("/d/" + docId)).text(), /unclear source|Reconcile the job ledger|Record a refund/);
  await assert.rejects(service.refundStep(docId, "deposit", { method: "trust", amountCents: 6001 }), { code: "over_refund" });
  await service.refundStep(docId, "deposit", { method: "trust", amountCents: 6000 });
  await service.refundStep(docId, "deposit", { method: "wire", amountCents: 6000 });
  const remaining = await business();
  assert.match(remaining, /\$40\.00 of the remaining credit has an unclear source/);
  assert.doesNotMatch(remaining, /Record a refund|Returned from trust/);
});

test("a signed change preserves prior versions and all statements even when a later proposal is open", async (t) => {
  const job = await fixture(t);
  const first = await job.sign();
  const deposit = await job.service.payStep(job.docId, "deposit", { amountCents: 10000, method: "cash" });
  const invoice = await job.service.invoice(job.docId, { amountCents: 12345 });
  const cancelled = await job.service.invoice(job.docId, { amountCents: 1100 });
  await job.service.voidInvoice(job.docId, cancelled.i, "private-message");
  const change = sampleForSelf("fence", "2026-12-01", "plus1wide")!;
  change.title = "Backyard with new gate";
  await job.service.proposeChange(job.docId, change, "Wider gate");
  const second = await job.sign(2);
  const payment = await job.service.recordPayment(job.docId, invoice.i);
  await job.service.proposeChange(job.docId, { ...change, title: "pending-title" }, "pending-reason");
  const { get, manifest, bytes } = await job.archive();
  assert.equal(sha256(get("agreements/version-1.pdf")), first.sealed);
  assert.equal(sha256(get("agreements/version-2.pdf")), second.sealed);
  assert.equal(sha256(get("invoices/invoice-1.pdf")), invoice.sealed);
  assert.equal(sha256(get("invoices/invoice-2.pdf")), cancelled.sealed);
  assert.equal(sha256(get("receipts/receipt-1.pdf")), deposit.sealed);
  assert.equal(sha256(get("receipts/receipt-2.pdf")), payment.sealed);
  assert.equal(manifest.versions[1].changeOrder, 1);
  assert.equal(manifest.versions[1].replaces, 1);
  for (const item of manifest.files) assert.equal(sha256(get(item.path)), item.sha256);
  const ledger = get("ledger.csv").toString();
  assert.equal(ledger, await bookkeepingCsv({ ...job, month: "2026-12" }));
  const last = rows(ledger).at(-1)!;
  assert.equal(last["Job ID"], manifest.jobId);
  assert.equal(last["Invoice version"], "1");
  assert.equal(last.Version, "2");
  assert.equal(last.Job, change.title);
  assert.equal(bytes.includes("pending-"), false);
  assert.equal(bytes.includes("private-message"), false);
});

test("the ledger strips private links from free text, including relative URLs with notes and connector keys", async t => {
  const job = await fixture(t);
  const token = "example-private-key-22";
  const doc = { ...job.input, title: `Fence /d/${job.docId}/notes/${token}.json`, to: { name: `Client /mcp/k/${token}` } };
  await job.service.revise(job.docId, doc, "Details");
  await job.sign(2);
  await job.service.invoice(job.docId, { amountCents: 1000 });
  const csv = await bookkeepingCsv({ ...job, month: "2026-12" });
  assert.equal(rows(csv)[0]!.Job, "Fence [link]");
  assert.equal(rows(csv)[0]!.Customer, "Client [link]");
  assert.equal((await job.archive()).get("ledger.csv").toString(), csv);
});

test("sender-filled uploads retain the original, reviewed and signed files under safe names", async (t) => {
  const job = await fixture(t);
  const { sampleForm } = await import("../../../packages/core/test/form-fixture.ts");
  const original = await sampleForm();
  const uploaded = await job.service.upload(original);
  const doc = { ...job.input, parts: [{kind: "text" as const, id: "terms", text: "Read the form."}], form: {
    pdf: uploaded.pdf, name: "../customer.pdf",
    fills: [{ kind: "text" as const, page: 2, x: 50, y: 300, w: 290, h: 18, text: "100 Sample Street" }],
    places: [{ kind: "signature" as const, signer: "s1", page: 2, x: 50, y: 520, w: 215, h: 22 }],
  } };
  await job.service.revise(job.docId, doc, "Use the form");
  const { sealed } = await job.sign(2, {});
  const { get, manifest } = await job.archive();
  const reviewed = await job.service.versionPdf(job.docId, 1);
  assert.notEqual(sha256(reviewed), sha256(original));
  assert.equal(sha256(get("source/version-1-uploaded.pdf")), sha256(original));
  assert.equal(sha256(get("source/version-1-reviewed.pdf")), sha256(reviewed));
  assert.equal(sha256(get("agreements/version-1.pdf")), sealed);
  assert.equal(manifest.versions[0].uploadedSha256, uploaded.pdf);
});

test("account invoice numbers, signed tax shares and trust activity survive CSV export safely", async (t) => {
  const job = await fixture(t, OWNER);
  const doc = { ...job.input, title: '=SUM(1,"3")', to: { name: "@client" }, tax: { bps: 500, label: "GST" } };
  await job.service.revise(job.docId, doc, "Update scope");
  await job.sign(2);
  const invoice = await job.service.invoice(job.docId, { owner: job.owner, amountCents: 10500 });
  await job.service.recordPayment(job.docId, invoice.i, { amountCents: 2100 });
  const voided = await job.service.invoice(job.docId, { owner: job.owner, amountCents: 10500 });
  await job.service.voidInvoice(job.docId, voided.i, "private-void");
  await job.service.payStep(job.docId, "deposit", { amountCents: 4200, source: "stripe", method: "card" });
  await job.service.refundStep(job.docId, "deposit", { amountCents: 1050, source: "stripe", method: "card" });
  await job.service.payStep(job.docId, "balance", { amountCents: 3200, method: "trust", heldBy: "Sample Trust Account" });
  const csv = await bookkeepingCsv({ ...job, month: "2026-12" });
  const entries = rows(csv);
  assert.deepEqual(entries.map(r => [r.Invoice, r["Invoice tax"], r["Payment tax"]]), [
    ["INV-000001", "5.00", ""], ["INV-000001", "", "1.00"], ["INV-000002", "5.00", ""],
    ["INV-000002", "-5.00", ""], ["", "", "2.00"], ["", "", "-0.50"], ["", "", ""],
  ]);
  assert.equal(entries[0]!.Customer, "'@client");
  assert.equal(entries[0]!.Job, "'=SUM(1,\"3\")");
  assert.equal(entries[4]!.Source, "stripe");
  assert.equal(entries.at(-1)!.Received, "");
  assert.equal(entries.at(-1)!["Held in trust"], "32.00");
  assert.equal((await job.archive()).manifest.files.find((f: {path: string}) => f.path === "receipts/receipt-1.pdf").invoice, "INV-000001");
});

test("neither an empty owner nor a different owner can export a job, and large owner scans never truncate", async (t) => {
  const job = await fixture(t);
  await assert.rejects(jobRecordsZip(job), { status: 409 });
  await job.sign();
  await assert.rejects(jobRecordsZip({ ...job, owner: OWNER }), { status: 404 });
  await assert.rejects(jobRecordsZip({ ...job, owner: "" }), { status: 404 });
  await assert.rejects(bookkeepingCsv({ ...job, month: "2026-12", owner: "" }), { status: 403 });
  await assert.rejects(bookkeepingCsv({ ...job, month: "2026-13" }), { status: 400 });
  await assert.rejects(bookkeepingCsv({ ...job, month: "2026-12", timeZone: "Missing/Zone" }), { status: 400 });
  for (let i = 0; i < 250; i++) await job.docs.add("other-" + i, "2024-01-01", job.owner);
  // The former 250-job cutoff no longer masks a missing history.
  await assert.rejects(bookkeepingCsv({ ...job, month: "2026-12" }), { status: 409 });
});

test("corrupted stored records cannot produce a misleading export or reveal raw stored text", async (t) => {
  const job = await fixture(t);
  await job.sign();
  const bill = await job.service.invoice(job.docId, { amountCents: 4000 });
  job.store.db.prepare("UPDATE blobs SET bytes = zeroblob(4400001) WHERE sha256 = ?").run(bill.sealed);
  await assert.rejects(jobRecordsZip(job), { status: 413 });
  job.store.db.prepare("UPDATE blobs SET bytes = x'00' WHERE sha256 = ?").run(bill.sealed);
  await assert.rejects(jobRecordsZip(job), { status: 409 });
  job.store.db.exec("UPDATE versions SET bytes = 'private-form-contents'");
  await assert.rejects(bookkeepingCsv({ ...job, month: "2026-12" }), { status: 409, message: /could not be verified/ });
  job.store.db.exec("UPDATE log SET hash = 'broken' WHERE seq = 1");
  await assert.rejects(jobRecordsZip(job), { status: 409 });
  await assert.rejects(bookkeepingCsv({ ...job, month: "2026-12" }), { status: 409 });
});
