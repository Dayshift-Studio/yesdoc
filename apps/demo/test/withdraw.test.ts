// Taking an agreement back before everyone has signed: from the page, or by
// the sender's assistant on their word. After it, the link gives out nothing.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { fileSealKey, mailCodeSender, memoryMailer, SigningService, SqliteStore, type DocInput } from "@yesdoc/core";

import { createApp } from "../src/app.ts";
import { memoryDocIndex } from "../src/docs.ts";

const KEY = "a-long-business-key", CONNECTOR_KEY = "a-connector-key-of-24-chars-or-more";
const dir = mkdtempSync(join(tmpdir(), "yesdoc-withdraw-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const sealKey = fileSealKey({ dir });
const mark = [[[10, 10], [200, 120], [400, 40]]];
const maya = { id: "s1", name: "Maya Chen", email: "maya@example.com" }, theo = { id: "s2", name: "Theo Park", email: "theo@example.com" };
const input = (signers: DocInput["signers"] = [maya]): DocInput => ({
  yesdoc: 1, title: "Kitchen repaint", date: "2026-12-01", currency: "CAD",
  from: { name: "Half Light", email: "studio@example.com" }, to: { name: "Maya Chen" }, signers,
  parts: [
    { kind: "lines", id: "work", items: [{ id: "paint", text: "Paint the kitchen", qty: 1, unitCents: 123400 }] },
    { kind: "text", id: "secret", text: "The side door code is with the neighbour." },
  ],
});

async function start(t: { after(fn: () => unknown): void }) {
  const store = new SqliteStore(":memory:"), mailer = memoryMailer(), from = "YesDoc <sign@example.com>";
  const now = () => new Date("2026-12-01T18:00:00Z");
  const service = new SigningService({ store, sealKey, sender: mailCodeSender(mailer, { from }), now });
  const server = createServer((req, res) => void app(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const app = createApp({ service, store, docs: memoryDocIndex(), businessKey: KEY, connectorKey: CONNECTOR_KEY, publicUrl: base, demo: false, links: { mailer, from }, now, log: () => {} });
  let cookie = "";
  const get = (path: string, as = "") => fetch(base + path, { redirect: "manual", headers: { accept: "text/html", ...(as ? { cookie: as } : {}) } });
  const post = (path: string, fields: Record<string, string>, as = cookie) => fetch(base + path, { method: "POST", redirect: "manual", headers: { cookie: as, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
  cookie = (await post("/business/signin", { key: KEY })).headers.get("set-cookie")!.split(";")[0]!;
  const send = async (doc: DocInput) => /\/business\/d\/([\w-]{22})/.exec((await post("/business/new", { json: JSON.stringify(doc), send: "1" })).headers.get("location")!)![1]!;
  const call = async (path: string, name: string, args: unknown) => {
    const response = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${CONNECTOR_KEY}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
    return ((await response.json()) as any).result;
  };
  const sign = async (id: string, signer: string) => {
    const { challengeId } = await service.requestCode(id, (await service.state(id)).version!.n, signer);
    const code = /^\s{4}(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
    return () => service.sign(id, { challengeId, code, typedName: signer === "s2" ? "Theo Park" : "Maya Chen", mark, agree: true });
  };
  return { get, post, send, sign, service, mailer, sender: () => cookie, tool: (name: string, args: unknown) => call("/mcp", name, args), reader: (name: string, args: unknown) => call("/mcp/reader", name, args) };
}
const flat = async (response: Response) => (await response.text()).replace(/\s+/g, " ");

test("the business withdraws an unsigned agreement, and its link stops showing the terms", async (t) => {
  const { get, post, send, sign, service, mailer, sender, reader } = await start(t);
  const id = await send(input());
  await service.freeze(id, 1);
  const finish = await sign(id, "s1");
  const page = await flat(await get(`/business/d/${id}`, sender()));
  assert.match(page, /<summary>Withdraw agreement<\/summary>/);
  const head = /name="head" value="([a-f0-9]{64})"/.exec(page)![1]!;

  // Only the sender can, and only over what they are looking at.
  assert.notEqual((await post(`/business/d/${id}/withdraw`, { head }, "")).headers.get("location"), `/business/d/${id}?did=recalled-mailed`);
  assert.equal((await service.state(id)).status, "frozen");
  const stale = await post(`/business/d/${id}/withdraw`, { head: "0".repeat(64), note: "Wrong person" });
  assert.equal(stale.status, 409);
  assert.match(await flat(stale), /changed while you were deciding.*value="Wrong person"/);

  mailer.sent.length = 0;
  const done = await post(`/business/d/${id}/withdraw`, { head, note: "This went to the wrong person." });
  assert.equal(done.headers.get("location"), `/business/d/${id}?did=recalled-mailed`);
  assert.deepEqual(mailer.sent.map((mail) => [mail.to, mail.subject]), [[maya.email, "Half Light withdrew Kitchen repaint"]]);
  assert.match(mailer.sent[0]!.text, /can no longer be signed[^]*This went to the wrong person\./);
  assert.doesNotMatch(mailer.sent[0]!.text, new RegExp(id), "no link back to a page with nothing on it");

  // Every address under the link is closed, not only the page.
  for (const path of ["", "/doc.json", "/record", "/record.json", "/v/1.pdf", "/plain-read.json", "/ask", "/sign"]) {
    const shut = await get(`/d/${id}${path}`);
    assert.equal(shut.status, 410, path);
    assert.doesNotMatch(await shut.text(), /side door|1,234|123400|maya@/i, path);
  }
  assert.match(await flat(await get(`/d/${id}`)), /Half Light withdrew this agreement.*This went to the wrong person\./);
  for (const path of ["freeze", "code", "sign", "request", "ask"]) assert.equal((await post(`/d/${id}/${path}`, { rev: "1" }, "")).status, 410, path);

  // A code already in hand signs nothing, and nothing else can be added.
  const gone = (error: any) => error.code === "withdrawn";
  await assert.rejects(finish(), gone);
  await assert.rejects(service.freeze(id, 1), gone);
  await assert.rejects(service.ask(id, { text: "Still on?" }), gone);
  await assert.rejects(service.revise(id, { ...input(), title: "Again" }, "Again"), gone);
  await assert.rejects(service.withdraw(id), gone);
  const read = await reader("read_agreement", { link: `/d/${id}` });
  assert.equal(read.structuredContent.code, "withdrawn");
  assert.doesNotMatch(JSON.stringify(read), /side door|1,234|123400/);

  // The sender keeps the agreement and its record, and can start again from it with the address left to fill in.
  const kept = await flat(await get(`/business/d/${id}`, sender()));
  assert.match(kept, /side door code/);
  assert.match(kept, /You withdrew this agreement/);
  assert.doesNotMatch(kept, /Email reminder|Copy SMS|>Revise</);
  assert.match(await flat(await get(`/d/${id}/record`, sender())), /Agreement withdrawn before everyone signed: This went to the wrong person\./);
  assert.equal((await post(`/business/d/${id}/send`, { rev: "1" })).status, 409);
  const list = await flat(await get("/business", sender()));
  assert.match(list, />Withdrawn</);
  assert.match(list, /Waiting <span class="count">0</);
  const again = (await post("/business/build", { from: id })).headers.get("location")!;
  const draft = await flat(await get(again.replace("/business/build/", "/live/"), sender()));
  assert.match(draft, /side door code/);
  assert.doesNotMatch(draft, /maya@example\.com/);
});

test("withdrawing after one of several has signed tells those invited, and is refused once everyone has", async (t) => {
  const { get, post, send, sign, service, mailer, sender } = await start(t);
  const id = await send(input([{ ...maya, order: 1 }, { ...theo, order: 2 }, { id: "s3", name: "Ann Lee", email: "ann@example.com", order: 3 }]));
  await service.freeze(id, 1);
  await (await sign(id, "s1"))();
  const head = async () => /name="head" value="([a-f0-9]{64})"/.exec(await flat(await get(`/business/d/${id}`, sender())))![1]!;
  assert.match(await flat(await get(`/business/d/${id}`, sender())), /Maya Chen already signed/);
  const deliver = mailer.send.bind(mailer);
  mailer.send = async (message) => { if (message.to === theo.email) throw new Error("down"); return deliver(message); };
  mailer.sent.length = 0;
  const done = await post(`/business/d/${id}/withdraw`, { head: await head() });
  assert.equal(done.headers.get("location"), `/business/d/${id}?did=recalled-unmailed`);
  assert.deepEqual(mailer.sent.map((mail) => mail.to), [maya.email], "Ann was never invited, so she hears nothing");
  assert.match(await flat(await get(`/business/d/${id}?did=recalled-unmailed`, sender())), /couldn’t confirm the email to every signer/);

  mailer.send = deliver;
  const signed = await send(input());
  await service.freeze(signed, 1);
  const before = (await service.state(signed)).head.hash;
  await (await sign(signed, "s1"))();
  assert.doesNotMatch(await flat(await get(`/business/d/${signed}`, sender())), /Withdraw agreement/);
  assert.equal((await post(`/business/d/${signed}/withdraw`, { head: before })).status, 409);
  assert.equal((await service.state(signed)).status, "signed");
});

test("the sender's assistant withdraws only on their yes, over what they reviewed", async (t) => {
  const { send, service, tool } = await start(t);
  const id = await send(input());
  await service.ask(id, { text: "Is the ceiling included?" });
  const { withdrawal } = (await tool("get_document", { documentId: id })).structuredContent;
  assert.deepEqual(withdrawal.signedBy, []);
  const args = { documentId: id, reviewedHead: withdrawal.reviewedHead };
  assert.equal((await tool("withdraw_document", args)).isError, true);
  assert.equal((await tool("withdraw_document", { ...args, reviewedHead: "0".repeat(64), confirmed: true })).isError, true);
  assert.equal((await service.state(id)).status, "open");
  const done = await tool("withdraw_document", { ...args, confirmed: true, reason: "The job is off." });
  assert.equal(done.structuredContent.mailed, true, done.content[0].text);
  const row = (await tool("list_documents", {})).structuredContent.documents[0];
  assert.deepEqual([row.status, row.outstanding, row.asksWaiting], ["withdrawn", [], undefined]);
  assert.equal((await tool("list_documents", { awaitingSignature: true })).structuredContent.documents.length, 0);
  const read = (await tool("get_document", { documentId: id })).structuredContent;
  assert.equal(read.status, "withdrawn");
  assert.equal(read.withdrawn.note, "The job is off.");
  assert.equal(read.withdrawal, undefined);
  assert.equal((await tool("withdraw_document", { ...args, confirmed: true })).isError, true);
  // Starting again from it is a new agreement, not a revision.
  const fresh = await tool("start_draft", { documentId: id });
  assert.equal(fresh.isError, undefined, fresh.content[0].text);
  assert.doesNotMatch(JSON.stringify(fresh), /maya@example\.com/);
});
